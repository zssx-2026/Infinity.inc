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
