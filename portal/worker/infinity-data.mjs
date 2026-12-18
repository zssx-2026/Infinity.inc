import { connect } from 'cloudflare:sockets';

// Infinity 数据服务：Worker 自己持有 GitHub 令牌，静态站只跟这里说话，浏览器不接触任何令牌。
// 数据落在私有仓库的 portal/state-web.json，KV 做读缓存。

const REPO = 'zssx-2026/infinity-auth-account-data';
const FILE = 'portal/state-web.json';
const MAX_BYTES = 1024 * 1024;
const CACHE_KEY = 'portal:state';

function corsHeaders(origin) {
  const allowed = origin && (/^https:\/\/([a-z0-9-]+\.)?(github\.io|workers\.dev|pages\.dev)$/.test(origin)
    || /^http:\/\/(127\.0\.0\.1|localhost)(:\d+)?$/.test(origin));
  const value = allowed ? origin : 'https://infinity-studio-craft.github.io';
  return {
    'Access-Control-Allow-Origin': value,
    'Access-Control-Allow-Methods': 'GET, POST, OPTIONS',
    'Access-Control-Allow-Headers': 'content-type, x-infinity-key',
    'Access-Control-Max-Age': '86400',
    Vary: 'Origin',
  };
}

function json(data, status, headers) {
  return new Response(JSON.stringify(data), {
    status: status || 200,
    headers: { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store', ...headers },
  });
}

async function readRepo(env) {
  const url = `https://api.github.com/repos/${REPO}/contents/${FILE}`;
  const response = await fetch(url, {
    headers: {
      Authorization: `Bearer ${env.GITHUB_TOKEN}`,
      Accept: 'application/vnd.github+json',
      'User-Agent': 'infinity-data-worker',
    },
  });
  if (response.status === 404) return { data: null, sha: null };
  if (!response.ok) throw new Error(`github read ${response.status}`);
  const payload = await response.json();
  const text = decodeURIComponent(escape(atob(payload.content.replace(/\n/g, ''))));
  return { data: JSON.parse(text), sha: payload.sha };
}

async function writeRepo(env, doc, sha) {
  const text = JSON.stringify(doc);
  const url = `https://api.github.com/repos/${REPO}/contents/${FILE}`;
  const body = {
    message: `portal state ${new Date().toISOString()}`,
    content: btoa(unescape(encodeURIComponent(text))),
  };
  if (sha) body.sha = sha;
  const response = await fetch(url, {
    method: 'PUT',
    headers: {
      Authorization: `Bearer ${env.GITHUB_TOKEN}`,
      Accept: 'application/vnd.github+json',
      'Content-Type': 'application/json',
      'User-Agent': 'infinity-data-worker',
    },
    body: JSON.stringify(body),
  });
  if (!response.ok) throw new Error(`github write ${response.status}`);
  const payload = await response.json();
  return payload.content ? payload.content.sha : null;
}


/* ---------------------------------------------------------------- VibeX 智能体通道
 * 令牌与上游都在服务端；浏览器只跟 Worker 的 SSE 说话。
 * 走 VibeX 的 /app-ws/{app_id}/ws WebSocket（Authorization: Bearer + RH-TOKEN）。
 */

const VIBEX_HOST = 'vibex.runninghub.cn';

function wsFrame(text) {
  const payload = new TextEncoder().encode(text);
  const mask = crypto.getRandomValues(new Uint8Array(4));
  const length = payload.length;
  let header;
  if (length < 126) {
    header = new Uint8Array([0x81, 0x80 | length]);
  } else if (length < 65536) {
    header = new Uint8Array([0x81, 0x80 | 126, (length >> 8) & 0xff, length & 0xff]);
  } else {
    header = new Uint8Array(10);
    header[0] = 0x81;
    header[1] = 0x80 | 127;
    new DataView(header.buffer).setBigUint64(2, BigInt(length));
  }
  const out = new Uint8Array(header.length + 4 + length);
  out.set(header, 0);
  out.set(mask, header.length);
  for (let i = 0; i < length; i += 1) out[header.length + 4 + i] = payload[i] ^ mask[i % 4];
  return out;
}

async function listApps(token) {
  const response = await fetch(`${VIBEX_BASE}/apps?page=1&page_size=1`, {
    headers: { Authorization: `Bearer ${token}`, 'X-Tenant-Id': 'rh', 'X-Vibex-Locale': 'zh-CN' },
  }).catch(() => null);
  if (!response || !response.ok) return '';
  const payload = await response.json().catch(() => null);
  const items = (payload && (payload.apps || payload.items || (payload.data && (payload.data.apps || payload.data.items)) || payload.data)) || [];
  const first = Array.isArray(items) ? items.find((item) => item && (item.app_id || item.id)) : null;
  return first ? String(first.app_id || first.id) : '';
}

async function resolveAppId(env, token) {
  if (env.VIBEX_APP_ID) return env.VIBEX_APP_ID;
  if (env.STATE) {
    const cached = await env.STATE.get('ai:vibex-app');
    if (cached) return cached;
  }
  const found = await listApps(token);
  if (found && env.STATE) await env.STATE.put('ai:vibex-app', found);
  return found;
}

async function agentStream({ token, appId, prompt, onDelta, signal }) {
  const socket = connect(`${VIBEX_HOST}:443`, { secureTransport: 'on' });
  await socket.opened;
  const writer = socket.writable.getWriter();
  const encoder = new TextEncoder();
  const key = btoa(String.fromCharCode(...crypto.getRandomValues(new Uint8Array(16))));
  const head = [
    `GET /app-ws/${appId}/ws HTTP/1.1`,
    `Host: ${VIBEX_HOST}`,
    'Upgrade: websocket',
    'Connection: Upgrade',
    `Sec-WebSocket-Key: ${key}`,
    'Sec-WebSocket-Version: 13',
    `Origin: https://${VIBEX_HOST}`,
    `Authorization: Bearer ${token}`,
    `RH-TOKEN: ${token}`,
    'X-Tenant-Id: rh',
    'X-Vibex-Locale: zh-CN',
    '',
    '',
  ].join('\r\n');
  await writer.write(encoder.encode(head));

  const reader = socket.readable.getReader();
  let buffer = new Uint8Array(0);
  let handshaked = false;
  let sentPrompt = false;
  let answer = '';
  let thinking = '';
  let finished = false;
  let handshakeStatus = '';
  let detail = '';
  const deadline = Date.now() + 110000;

  const send = async (payload) => writer.write(wsFrame(JSON.stringify(payload)));
  const handle = async (text) => {
    let event = null;
    try { event = JSON.parse(text); } catch { return; }
    if (event.type === 'ready' && !sentPrompt) {
      await send({ type: 'prompt', text: prompt, permission_mode: 'dontAsk' });
      sentPrompt = true;
      return;
    }
    if (event.type === 'error') {
      onDelta({ type: 'error', message: String(event.message || event.error || '上游错误').slice(0, 200) });
      finished = true;
      return;
    }
    const payload = event.event || event;
    if (payload && payload.type === 'stream_event' && payload.event) {
      const stream = payload.event;
      if (stream.type === 'content_block_delta' && stream.delta) {
        if (stream.delta.type === 'text_delta' && stream.delta.text) {
          answer += stream.delta.text;
          onDelta({ type: 'delta', delta: stream.delta.text });
        } else if (stream.delta.type === 'thinking_delta' && stream.delta.thinking) {
          thinking += stream.delta.thinking;
          onDelta({ type: 'thinking', delta: stream.delta.thinking });
        }
      }
      return;
    }
    if (payload && payload.type === 'result') {
      finished = true;
      return;
    }
  };

  try {
    while (!finished && Date.now() < deadline) {
      const { value, done } = await reader.read();
      if (done) break;
      if (!value) continue;
      const merged = new Uint8Array(buffer.length + value.length);
      merged.set(buffer, 0);
      merged.set(value, buffer.length);
      buffer = merged;
      if (!handshaked) {
        const text = new TextDecoder().decode(buffer);
        const end = text.indexOf('\r\n\r\n');
        if (end < 0) continue;
        handshakeStatus = text.slice(0, text.indexOf('\r\n'));
        if (!/ 101 /.test(handshakeStatus)) {
          detail = text.slice(0, 300);
          onDelta({ type: 'error', message: handshakeStatus.slice(0, 160) });
          finished = true;
          break;
        }
        buffer = buffer.slice(new TextEncoder().encode(text.slice(0, end + 4)).length);
        handshaked = true;
        await send({ type: 'init', cwd: '/', replay: false });
      }
      let offset = 0;
      const decoder = new TextDecoder();
      while (buffer.length - offset >= 2) {
        const first = buffer[offset];
        const second = buffer[offset + 1];
        const opcode = first & 0x0f;
        let length = second & 0x7f;
        let extra = 2;
        if (length === 126) {
          if (buffer.length - offset < 4) break;
          length = (buffer[offset + 2] << 8) | buffer[offset + 3];
          extra = 4;
        } else if (length === 127) {
          if (buffer.length - offset < 10) break;
          const view = new DataView(buffer.buffer, buffer.byteOffset + offset + 2, 8);
          length = Number(view.getBigUint64(0));
          extra = 10;
        }
        if (buffer.length - offset < extra + length) break;
        const payloadBytes = buffer.slice(offset + extra, offset + extra + length);
        offset += extra + length;
        if (opcode === 8) { finished = true; break; }
        if (opcode === 1) {
          const text = decoder.decode(payloadBytes);
          for (const line of text.split('\n')) {
            if (line.trim()) await handle(line);
          }
        }
      }
      buffer = buffer.slice(offset);
      if (signal && signal.aborted) finished = true;
    }
  } finally {
    try { await writer.close(); } catch { /* ignore */ }
    try { await reader.cancel(); } catch { /* ignore */ }
    try { socket.close(); } catch { /* ignore */ }
  }
  return { answer, thinking, handshakeStatus, detail };
}

/* ---------------------------------------------------------------- 上游模型（VibeX 托管） */

const VIBEX_BASE = 'https://vibex.runninghub.cn/vc/api';
const VIBEX_ROUTES = ['/chat/completions', '/v1/chat/completions', '/llm/chat/completions', '/aigc/chat'];
const ROUTE_KEY = 'ai:vibex-route';
const MODELS_KEY = 'ai:vibex-models';

function vibexHeaders(token) {
  return {
    Authorization: `Bearer ${token}`,
    'x-api-key': token,
    'content-type': 'application/json',
    accept: 'text/event-stream, application/json',
    origin: 'https://vibex.runninghub.cn',
    referer: 'https://vibex.runninghub.cn/',
  };
}

function collectModels(payload) {
  const out = new Set();
  const walk = (node, depth) => {
    if (!node || depth > 4) return;
    if (Array.isArray(node)) {
      node.forEach((item) => walk(item, depth + 1));
      return;
    }
    if (typeof node === 'object') {
      const id = node.id || node.model || node.modelId || node.name || node.code;
      if (typeof id === 'string' && id) out.add(id);
      Object.values(node).forEach((value) => {
        if (value && typeof value === 'object') walk(value, depth + 1);
      });
    }
  };
  walk(payload, 0);
  return [...out].filter((id) => id.length < 64).slice(0, 64);
}

async function discoverRoute(env, token) {
  if (env.STATE) {
    const cached = await env.STATE.get(ROUTE_KEY);
    if (cached) return { route: cached, status: 200 };
  }
  for (const route of VIBEX_ROUTES) {
    let response;
    try {
      response = await fetch(`${VIBEX_BASE}${route}`, {
        method: 'POST',
        headers: vibexHeaders(token),
        body: JSON.stringify({ model: 'qwen3.8max', messages: [{ role: 'user', content: 'ping' }], stream: false, max_tokens: 8, temperature: 0 }),
      });
    } catch {
      continue;
    }
    if (response.status === 404) continue;
    if (response.ok && env.STATE) await env.STATE.put(ROUTE_KEY, route);
    return { route, status: response.status };
  }
  return { route: VIBEX_ROUTES[0], status: 404 };
}

let MEM_MODELS = { at: 0, models: [] };

async function aiStatus(env) {
  const token = env.VIBEX_TOKEN || '';
  const status = { provider: 'vibex', configured: Boolean(token), base: VIBEX_BASE, model: env.VIBEX_MODEL || '', appId: '', models: [] };
  if (!token) return status;
  status.appId = await resolveAppId(env, token);
  if (MEM_MODELS.models.length && Date.now() - MEM_MODELS.at < 10 * 60 * 1000) {
    return { ...status, models: MEM_MODELS.models, cached: true };
  }
  if (env.STATE) {
    const cached = await env.STATE.get(MODELS_KEY, 'json');
    if (cached && Array.isArray(cached.models) && cached.models.length) {
      MEM_MODELS = { at: Date.now(), models: cached.models };
      return { ...status, models: cached.models, cached: true };
    }
  }
  try {
    const response = await fetch(`${VIBEX_BASE}/llm-providers`, { headers: vibexHeaders(token) });
    if (!response.ok) return { ...status, models: [], note: `providers-${response.status}` };
    const payload = await response.json().catch(() => null);
    const models = collectModels(payload);
    if (models.length) {
      MEM_MODELS = { at: Date.now(), models };
      if (env.STATE) await env.STATE.put(MODELS_KEY, JSON.stringify({ models, at: Date.now() }));
    }
    return { ...status, models, note: models.length ? '' : 'providers-empty' };
  } catch (error) {
    return { ...status, models: [], note: String((error && error.message) || error).slice(0, 80) };
  }
}

async function aiRelay(request, env, headers) {
  const token = env.VIBEX_TOKEN || '';
  if (!token) return json({ ok: false, error_code: 'TOKEN_MISSING', message: '上游令牌未配置' }, 409, headers);
  const body = await request.json().catch(() => null);
  if (!body || !Array.isArray(body.messages) || !body.messages.length) {
    return json({ ok: false, error_code: 'EMPTY_MESSAGES', message: '缺少 messages' }, 422, headers);
  }
  const appId = await resolveAppId(env, token);
  if (!appId) return json({ ok: false, error_code: 'APP_MISSING', message: 'VibeX 账号下没有可用应用' }, 409, headers);

  const history = body.messages
    .filter((item) => item && item.content)
    .map((item) => `${item.role === 'assistant' ? 'Assistant' : item.role === 'system' ? 'System' : 'User'}: ${String(item.content).slice(0, 4000)}`);
  const prompt = history.length > 1
    ? `继续下面的对话，只输出你作为助手的下一条回复，不要写代码、不要使用工具、不要解释过程。\n\n${history.join('\n\n')}\n\nAssistant:`
    : String(history[0] || '').replace(/^User:\s*/, '');

  const model = String(body.model || env.VIBEX_MODEL || 'vibex');
  if (!body.stream) {
    let text = '';
    let thinking = '';
    const result = await agentStream({
      token,
      appId,
      prompt,
      onDelta: (event) => {
        if (event.type === 'delta') text += event.delta;
        else if (event.type === 'thinking') thinking += event.delta;
      },
    });
    if (!text) text = result.answer;
    if (!text) return json({ ok: false, error_code: 'EMPTY_ANSWER', message: thinking ? '上游只返回了思考内容' : '上游没有返回内容' }, 502, headers);
    return json({
      ok: true,
      text,
      thinking,
      model,
      usage: {
        prompt_tokens: Math.max(1, Math.ceil(prompt.length / 4)),
        completion_tokens: Math.max(1, Math.ceil(text.length / 4)),
        total_tokens: Math.max(2, Math.ceil((prompt.length + text.length) / 4)),
      },
    }, 200, headers);
  }

  const stream = new ReadableStream({
    async start(controller) {
      const encoder = new TextEncoder();
      const send = (payload) => controller.enqueue(encoder.encode(`data: ${JSON.stringify(payload)}\n\n`));
      let text = '';
      try {
        send({ type: 'start', model });
        const result = await agentStream({
          token,
          appId,
          prompt,
          onDelta: (event) => {
            if (event.type === 'delta') {
              text += event.delta;
              send({ choices: [{ delta: { content: event.delta } }] });
            } else if (event.type === 'thinking') {
              send({ choices: [{ delta: { reasoning_content: event.delta } }] });
            } else if (event.type === 'error') {
              send({ error: { message: event.message } });
            }
          },
        });
        if (!text && result.answer) {
          text = result.answer;
          send({ choices: [{ delta: { content: result.answer } }] });
        }
        const usage = {
          prompt_tokens: Math.max(1, Math.ceil(prompt.length / 4)),
          completion_tokens: Math.max(1, Math.ceil(text.length / 4)),
        };
        usage.total_tokens = usage.prompt_tokens + usage.completion_tokens;
        send({ type: 'done', usage });
      } catch (error) {
        send({ error: { message: String((error && error.message) || error).slice(0, 160) } });
      } finally {
        controller.enqueue(encoder.encode('data: [DONE]\n\n'));
        controller.close();
      }
    },
  });
  return new Response(stream, {
    status: 200,
    headers: { ...headers, 'content-type': 'text/event-stream; charset=utf-8', 'cache-control': 'no-store' },
  });
}

async function loadState(env) {
  if (env.STATE) {
    const cached = await env.STATE.get(CACHE_KEY, 'json');
    if (cached) return cached;
  }
  const stored = await readRepo(env);
  if (stored.data && env.STATE) await env.STATE.put(CACHE_KEY, JSON.stringify(stored.data));
  return stored.data;
}

export default {
  async fetch(request, env) {
    const origin = request.headers.get('Origin') || '';
    const headers = corsHeaders(origin);
    if (request.method === 'OPTIONS') return new Response(null, { status: 204, headers });

    const url = new URL(request.url);
    const authed = !env.PORTAL_KEY || request.headers.get('x-infinity-key') === env.PORTAL_KEY;

    try {
      if (url.pathname === '/health') {
        return json({ ok: true, service: 'infinity-data', repo: REPO, file: FILE, cache: Boolean(env.STATE) }, 200, headers);
      }

      if (url.pathname === '/api/ai/status') {
        return json({ ok: true, data: await aiStatus(env) }, 200, headers);
      }

      if (url.pathname === '/api/ai/selftest' && request.method === 'GET') {
        const q = (url.searchParams.get('q') || '用一句话介绍你自己').slice(0, 200);
        const token = env.VIBEX_TOKEN || '';
        const appId = await resolveAppId(env, token);
        let text = '';
        let thinking = '';
        const started = Date.now();
        const result = await agentStream({
          token,
          appId,
          prompt: q,
          onDelta: (event) => {
            if (event.type === 'delta') text += event.delta;
            else if (event.type === 'thinking') thinking += event.delta;
          },
        });
        return json({ ok: Boolean(text || result.answer), appId, ms: Date.now() - started, handshake: result.handshakeStatus, detail: result.detail || '', text: (text || result.answer).slice(0, 600), thinking: thinking.slice(0, 200) }, 200, headers);
      }

      if (url.pathname === '/api/ai/relay' && request.method === 'POST') {
        return await aiRelay(request, env, headers);
      }

      if (url.pathname === '/state' && request.method === 'GET') {
        const data = await loadState(env);
        return json({ ok: true, data }, 200, headers);
      }

      if (url.pathname === '/state' && request.method === 'POST') {
        if (!authed) return json({ ok: false, error_code: 'FORBIDDEN', message: 'key required' }, 403, headers);
        const text = await request.text();
        if (text.length > MAX_BYTES) return json({ ok: false, error_code: 'TOO_LARGE', message: 'state too large' }, 413, headers);
        let doc = null;
        try { doc = JSON.parse(text); } catch { return json({ ok: false, error_code: 'BAD_JSON', message: 'invalid json' }, 400, headers); }
        let sha = null;
        try { sha = (await readRepo(env)).sha; } catch { sha = null; }
        const nextSha = await writeRepo(env, doc, sha);
        if (env.STATE) await env.STATE.put(CACHE_KEY, JSON.stringify(doc));
        return json({ ok: true, sha: nextSha, saved_at: Date.now() }, 200, headers);
      }

      return json({ ok: false, error_code: 'NOT_FOUND', message: 'unknown route' }, 404, headers);
    } catch (error) {
      return json({ ok: false, error_code: 'UPSTREAM_ERROR', message: String(error && error.message ? error.message : error) }, 502, headers);
    }
  },
};
