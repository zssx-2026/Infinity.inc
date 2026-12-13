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

async function aiStatus(env) {
  const token = env.VIBEX_TOKEN || '';
  const status = { provider: 'vibex', configured: Boolean(token), base: VIBEX_BASE, model: env.VIBEX_MODEL || '', models: [] };
  if (!token) return status;
  if (env.STATE) {
    const cached = await env.STATE.get(MODELS_KEY, 'json');
    if (cached && Array.isArray(cached.models) && cached.models.length) return { ...status, models: cached.models, cached: true };
  }
  try {
    const response = await fetch(`${VIBEX_BASE}/llm-providers`, { headers: vibexHeaders(token) });
    if (!response.ok) return { ...status, models: [], note: `providers-${response.status}` };
    const payload = await response.json().catch(() => null);
    const models = collectModels(payload);
    if (models.length && env.STATE) await env.STATE.put(MODELS_KEY, JSON.stringify({ models, at: Date.now() }));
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
  const model = String(body.model || env.VIBEX_MODEL || 'qwen3.8max');
  const { route, status } = await discoverRoute(env, token);
  if (status === 401 || status === 403) {
    return json({ ok: false, error_code: 'TOKEN_REJECTED', message: `上游拒绝令牌（${status}）` }, 401, headers);
  }
  let response;
  try {
    response = await fetch(`${VIBEX_BASE}${route}`, {
      method: 'POST',
      headers: vibexHeaders(token),
      body: JSON.stringify({
        model,
        messages: body.messages.map((item) => ({
          role: item.role === 'assistant' ? 'assistant' : item.role === 'system' ? 'system' : 'user',
          content: String(item.content || ''),
        })),
        stream: Boolean(body.stream),
        temperature: typeof body.temperature === 'number' ? body.temperature : 0.7,
      }),
    });
  } catch (error) {
    return json({ ok: false, error_code: 'UPSTREAM_UNREACHABLE', message: String((error && error.message) || error).slice(0, 120) }, 502, headers);
  }
  if (!response.ok) {
    const detail = await response.text().catch(() => '');
    if (env.STATE && response.status === 404) await env.STATE.delete(ROUTE_KEY);
    return json({ ok: false, error_code: 'UPSTREAM_ERROR', status: response.status, message: detail.slice(0, 200) || `上游返回 ${response.status}` }, 502, headers);
  }
  if (!body.stream) {
    const payload = await response.json().catch(() => null);
    const message = payload && payload.choices && payload.choices[0] && payload.choices[0].message;
    const text = message ? message.content : (payload && typeof payload.text === 'string' ? payload.text : '');
    return json({ ok: true, text: text || '', model: (payload && payload.model) || model, usage: (payload && payload.usage) || null, route }, 200, headers);
  }
  return new Response(response.body, {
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
