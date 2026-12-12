// 部署对话云 Worker：KV 存 GitHub 令牌，Worker 负责读写私有仓库的 Release。

import fs from 'node:fs';

const CF_TOKEN = process.env.CF_TOKEN;
const CF_ACCOUNT = process.env.CF_ACCOUNT;
const GH_TOKEN = process.env.GITHUB_TOKEN;
if (!CF_TOKEN || !CF_ACCOUNT || !GH_TOKEN) throw new Error('CF_TOKEN / CF_ACCOUNT / GITHUB_TOKEN required');

const base = `https://api.cloudflare.com/client/v4/accounts/${CF_ACCOUNT}`;
const cfHeaders = { Authorization: `Bearer ${CF_TOKEN}` };

async function cf(path, init = {}) {
  const response = await fetch(`${base}${path}`, { ...init, headers: { ...cfHeaders, ...(init.headers || {}) } });
  const data = await response.json().catch(() => ({}));
  if (!response.ok || data.success === false) {
    throw new Error(`${response.status} ${path} :: ${JSON.stringify(data.errors || data).slice(0, 300)}`);
  }
  return data.result;
}

// 1. KV
const namespaces = await cf('/storage/kv/namespaces');
let kv = (namespaces || []).find((item) => item.title === 'infinity-chat-kv');
if (!kv) kv = await cf('/storage/kv/namespaces', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ title: 'infinity-chat-kv' }) });
process.stdout.write(`kv ${kv.id}\n`);

await fetch(`${base}/storage/kv/namespaces/${kv.id}/values/github_token`, { method: 'PUT', headers: cfHeaders, body: GH_TOKEN });
await fetch(`${base}/storage/kv/namespaces/${kv.id}/values/repo`, { method: 'PUT', headers: cfHeaders, body: 'zssx-2026/infinity-chat-data' });

// 2. workers.dev 子域
let subdomain = '';
try {
  const current = await cf('/workers/subdomain');
  subdomain = current && current.subdomain ? current.subdomain : '';
} catch {
  subdomain = '';
}
if (!subdomain) {
  const created = await cf('/workers/subdomain', {
    method: 'PUT',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ subdomain: 'infinity-zssx' }),
  });
  subdomain = created.subdomain || 'infinity-zssx';
}
process.stdout.write(`subdomain ${subdomain}\n`);

// 3. 上传脚本
const source = fs.readFileSync(new URL('../worker/chat-worker.mjs', import.meta.url), 'utf8');
const metadata = {
  main_module: 'chat-worker.mjs',
  compatibility_date: '2026-10-01',
  bindings: [{ type: 'kv_namespace', name: 'CHAT_KV', namespace_id: kv.id }],
};
const form = new FormData();
form.append('metadata', new Blob([JSON.stringify(metadata)], { type: 'application/json' }));
form.append('chat-worker.mjs', new Blob([source], { type: 'application/javascript+module' }), 'chat-worker.mjs');

const uploadResponse = await fetch(`${base}/workers/scripts/infinity-chat-api`, {
  method: 'PUT',
  headers: cfHeaders,
  body: form,
});
const uploadText = await uploadResponse.text();
if (!uploadResponse.ok) throw new Error(`upload ${uploadResponse.status} :: ${uploadText.slice(0, 400)}`);

process.stdout.write(`worker https://infinity-chat-api.${subdomain}.workers.dev\n`);
