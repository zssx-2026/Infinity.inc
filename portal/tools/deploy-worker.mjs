// 用 Cloudflare API 直接部署 Worker（不需要 wrangler），并把密钥写进 Worker 的 secret。
// 令牌从环境变量读，不落盘、不打印。
import fs from 'node:fs';

const ACCOUNT = process.env.CF_ACCOUNT || 'd727ace860ffba8f651f779a14778b1b';
const TOKEN = process.env['cloudflare-zssx-main'] || process.env.CF_TOKEN;
const NAME = process.env.WORKER_NAME || 'infinity-data';
const SCRIPT = process.argv[2] || 'portal/worker/infinity-data.mjs';
const KV_TITLE = 'infinity_portal';
const API = 'https://api.cloudflare.com/client/v4';

if (!TOKEN) {
  console.error('missing cloudflare token');
  process.exit(1);
}

const auth = { Authorization: `Bearer ${TOKEN}` };

async function ensureKv() {
  const list = await fetch(`${API}/accounts/${ACCOUNT}/storage/kv/namespaces?per_page=100`, { headers: auth }).then((r) => r.json());
  const found = (list.result || []).find((item) => item.title === KV_TITLE);
  if (found) return found.id;
  const created = await fetch(`${API}/accounts/${ACCOUNT}/storage/kv/namespaces`, {
    method: 'POST',
    headers: { ...auth, 'Content-Type': 'application/json' },
    body: JSON.stringify({ title: KV_TITLE }),
  }).then((r) => r.json());
  if (!created.success) throw new Error(`kv create failed: ${JSON.stringify(created.errors)}`);
  return created.result.id;
}

async function upload(namespaceId) {
  const source = fs.readFileSync(SCRIPT, 'utf8');
  const metadata = {
    main_module: 'infinity-data.mjs',
    compatibility_date: '2026-01-01',
    bindings: [
      { type: 'kv_namespace', name: 'STATE', namespace_id: namespaceId },
      { type: 'plain_text', name: 'PORTAL_KEY', text: process.env.PORTAL_KEY || 'infinity-portal-static' },
    ],
  };
  const form = new FormData();
  form.append('metadata', new Blob([JSON.stringify(metadata)], { type: 'application/json' }));
  form.append('infinity-data.mjs', new Blob([source], { type: 'application/javascript+module' }), 'infinity-data.mjs');
  const response = await fetch(`${API}/accounts/${ACCOUNT}/workers/scripts/${NAME}`, {
    method: 'PUT',
    headers: auth,
    body: form,
  });
  const payload = await response.json();
  if (!payload.success) throw new Error(`upload failed: ${JSON.stringify(payload.errors)}`);
  return payload.result;
}

async function putSecret(key, value) {
  const response = await fetch(`${API}/accounts/${ACCOUNT}/workers/scripts/${NAME}/secrets`, {
    method: 'PUT',
    headers: { ...auth, 'Content-Type': 'application/json' },
    body: JSON.stringify({ name: key, text: value, type: 'secret_text' }),
  });
  const payload = await response.json();
  if (!payload.success) throw new Error(`secret ${key} failed: ${JSON.stringify(payload.errors)}`);
  console.log(`secret ${key} set`);
}

async function enableSubdomain() {
  const response = await fetch(`${API}/accounts/${ACCOUNT}/workers/scripts/${NAME}/subdomain`, {
    method: 'POST',
    headers: { ...auth, 'Content-Type': 'application/json' },
    body: JSON.stringify({ enabled: true }),
  });
  const payload = await response.json();
  const info = await fetch(`${API}/accounts/${ACCOUNT}/workers/subdomain`, { headers: auth }).then((r) => r.json());
  const sub = info.result ? info.result.subdomain : 'zssx2026';
  return { ok: payload.success, url: `https://${NAME}.${sub}.workers.dev` };
}

const kv = await ensureKv();
await upload(kv);
const github = process.env.GITHUB_DATA_TOKEN || process.env['gittoken_zssx-2026_1'];
if (github) await putSecret('GITHUB_TOKEN', github);
const vibex = process.env.VIBEX_TOKEN;
if (vibex) await putSecret('VIBEX_TOKEN', vibex);
const hosted = await enableSubdomain();
console.log(JSON.stringify({ deployed: NAME, kv, url: hosted.url }));
