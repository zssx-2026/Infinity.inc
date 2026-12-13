// 把 VibeX 令牌写进 Worker 的服务端密钥（令牌只存在 Cloudflare，不进前端、不进仓库）。
// 用法：VIBEX_TOKEN=xxx node portal/tools/set-vibex-token.mjs
import fs from 'node:fs';

const ACCOUNT = process.env.CF_ACCOUNT || 'd727ace860ffba8f651f779a14778b1b';
const TOKEN = process.env['cloudflare-zssx-main'] || process.env.CF_TOKEN;
const NAME = process.env.WORKER_NAME || 'infinity-data';
const API = 'https://api.cloudflare.com/client/v4';
const VIBEX = 'https://vibex.runninghub.cn/vc/api';
const value = String(process.env.VIBEX_TOKEN || '').trim();

if (!TOKEN) { console.error('missing cloudflare token'); process.exit(1); }
if (!value) { console.error('missing VIBEX_TOKEN'); process.exit(1); }

const headers = {
  Authorization: `Bearer ${value}`,
  'x-api-key': value,
  origin: 'https://vibex.runninghub.cn',
  referer: 'https://vibex.runninghub.cn/',
};

async function probe() {
  const providers = await fetch(`${VIBEX}/llm-providers`, { headers }).catch(() => null);
  const providerStatus = providers ? providers.status : 0;
  const list = providers && providers.ok ? await providers.json().catch(() => null) : null;
  let chatStatus = 0;
  let chatModel = '';
  for (const route of ['/chat/completions', '/v1/chat/completions', '/llm/chat/completions', '/aigc/chat']) {
    const response = await fetch(`${VIBEX}${route}`, {
      method: 'POST',
      headers: { ...headers, 'content-type': 'application/json' },
      body: JSON.stringify({ model: 'qwen3.8max', messages: [{ role: 'user', content: 'ping' }], stream: false, max_tokens: 8 }),
    }).catch(() => null);
    if (!response) continue;
    if (response.status !== 404) { chatStatus = response.status; chatModel = route; break; }
  }
  const ids = [];
  const walk = (node, depth) => {
    if (!node || depth > 4) return;
    if (Array.isArray(node)) { node.forEach((item) => walk(item, depth + 1)); return; }
    if (typeof node === 'object') {
      const id = node.id || node.model || node.modelId || node.name || node.code;
      if (typeof id === 'string' && id) ids.push(id);
      Object.values(node).forEach((v) => { if (v && typeof v === 'object') walk(v, depth + 1); });
    }
  };
  walk(list, 0);
  return { providerStatus, chatStatus, chatModel, models: [...new Set(ids)].slice(0, 24) };
}

const result = await probe();
console.log(JSON.stringify(result));

const put = await fetch(`${API}/accounts/${ACCOUNT}/workers/scripts/${NAME}/secrets`, {
  method: 'PUT',
  headers: { Authorization: `Bearer ${TOKEN}`, 'Content-Type': 'application/json' },
  body: JSON.stringify({ name: 'VIBEX_TOKEN', text: value, type: 'secret_text' }),
}).then((r) => r.json()).catch((e) => ({ success: false, errors: [String(e)] }));

if (!put.success) {
  console.error('secret failed', JSON.stringify(put.errors || put).slice(0, 300));
  process.exit(1);
}

const worker = await fetch(`https://${NAME}.zssx2026.workers.dev/api/ai/status`).then((r) => r.json()).catch(() => null);
console.log(JSON.stringify({ secret: 'VIBEX_TOKEN set', status: worker && worker.data }));
fs.writeFileSync('portal/.vibex-token.stamp', new Date().toISOString());
