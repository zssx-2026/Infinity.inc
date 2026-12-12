// Infinity 对话云：用 KV 里的 GitHub 令牌读写私有仓库的 Release。

const API = 'https://api.github.com';
const UPLOAD = 'https://uploads.github.com';
const ASSET = 'conversation.json';

const CORS = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'Content-Type',
  'Access-Control-Allow-Methods': 'GET, POST, DELETE, OPTIONS',
};

function json(body, status = 200) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store', ...CORS },
  });
}

async function token(env) {
  return env.CHAT_KV ? (await env.CHAT_KV.get('github_token')) || '' : '';
}

async function repoName(env) {
  return env.CHAT_KV ? (await env.CHAT_KV.get('repo')) || '' : '';
}

async function gh(env, path, init = {}) {
  const key = await token(env);
  if (!key) return new Response('no token', { status: 500 });
  return fetch(`${API}${path}`, {
    ...init,
    headers: {
      Authorization: `Bearer ${key}`,
      Accept: 'application/vnd.github+json',
      'User-Agent': 'infinity-chat',
      ...(init.headers || {}),
    },
  });
}

async function ensureRepo(env) {
  let repo = await repoName(env);
  const key = await token(env);
  if (!repo) {
    const me = await fetch(`${API}/user`, { headers: { Authorization: `Bearer ${key}`, 'User-Agent': 'infinity-chat' } });
    if (!me.ok) return null;
    const profile = await me.json();
    repo = `${profile.login}/infinity-chat-data`;
    await env.CHAT_KV.put('repo', repo);
  }
  const existing = await gh(env, `/repos/${repo}`);
  if (existing.ok) return repo;
  if (existing.status !== 404) return null;
  const created = await gh(env, '/user/repos', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ name: 'infinity-chat-data', description: 'InfinityAI conversations', private: true, auto_init: true }),
  });
  return created.ok ? repo : null;
}

async function listConversations(env, repo) {
  const response = await gh(env, `/repos/${repo}/releases?per_page=100`);
  if (!response.ok) return { ok: false, status: response.status };
  const list = await response.json();
  return {
    ok: true,
    items: list.map((release) => ({
      id: release.id,
      title: release.name || release.tag_name,
      created_at: release.created_at,
      updated_at: release.updated_at,
      asset: (release.assets || []).find((item) => item.name === ASSET) || null,
    })),
  };
}

async function removeAsset(env, repo, releaseId) {
  const response = await gh(env, `/repos/${repo}/releases/${releaseId}/assets`);
  if (!response.ok) return;
  const assets = await response.json();
  for (const asset of assets) {
    if (asset.name !== ASSET) continue;
    await gh(env, `/repos/${repo}/releases/assets/${asset.id}`, { method: 'DELETE' });
  }
}

async function upload(env, repo, releaseId, conversation) {
  await removeAsset(env, repo, releaseId);
  const key = await token(env);
  const response = await fetch(`${UPLOAD}/repos/${repo}/releases/${releaseId}/assets?name=${ASSET}`, {
    method: 'POST',
    headers: { Authorization: `Bearer ${key}`, 'Content-Type': 'application/json', 'User-Agent': 'infinity-chat' },
    body: JSON.stringify(conversation),
  });
  return response.ok ? { ok: true } : { ok: false, status: response.status };
}

async function save(env, repo, { id, title, messages }) {
  let releaseId = id;
  if (!releaseId) {
    const created = await gh(env, `/repos/${repo}/releases`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ tag_name: `chat-${Date.now()}`, name: String(title || '对话').slice(0, 120), body: 'InfinityAI', prerelease: true }),
    });
    if (!created.ok) return { ok: false, status: created.status };
    const release = await created.json();
    releaseId = release.id;
  }
  const uploaded = await upload(env, repo, releaseId, {
    title: String(title || '对话').slice(0, 120),
    updated_at: new Date().toISOString(),
    messages,
  });
  if (!uploaded.ok) return uploaded;
  return { ok: true, id: releaseId };
}

async function load(env, repo, id, assetId) {
  if (!assetId) return { ok: true, conversation: null };
  const key = await token(env);
  const response = await fetch(`${API}/repos/${repo}/releases/assets/${assetId}`, {
    headers: { Authorization: `Bearer ${key}`, Accept: 'application/octet-stream', 'User-Agent': 'infinity-chat' },
  });
  if (!response.ok) return { ok: false, status: response.status };
  const text = await response.text();
  try {
    return { ok: true, conversation: JSON.parse(text) };
  } catch {
    return { ok: true, conversation: null };
  }
}

export default {
  async fetch(request, env) {
    if (request.method === 'OPTIONS') return new Response(null, { status: 204, headers: CORS });
    const url = new URL(request.url);

    if (url.pathname === '/health') return json({ ok: true });

    const repo = await ensureRepo(env);
    if (!repo) return json({ ok: false, error: 'repo_unavailable' }, 502);

    if (url.pathname === '/list' && request.method === 'GET') {
      const result = await listConversations(env, repo);
      return json(result, result.ok ? 200 : 502);
    }

    if (url.pathname === '/item' && request.method === 'GET') {
      const id = Number(url.searchParams.get('id'));
      const assetId = Number(url.searchParams.get('asset'));
      const result = await load(env, repo, id, assetId);
      return json(result, result.ok ? 200 : 502);
    }

    if (url.pathname === '/save' && request.method === 'POST') {
      const body = await request.json().catch(() => ({}));
      const result = await save(env, repo, body);
      return json(result, result.ok ? 200 : 502);
    }

    if (url.pathname === '/delete' && request.method === 'DELETE') {
      const id = Number(url.searchParams.get('id'));
      const response = await gh(env, `/repos/${repo}/releases/${id}`, { method: 'DELETE' });
      return json({ ok: response.ok }, response.ok ? 200 : 502);
    }

    return json({ ok: false, error: 'not_found' }, 404);
  },
};
