// 本机模型网关：把站内 InfinityAI 接到本机或任意的 OpenAI 兼容后端。
// - GET  /v1/models           聚合探测本机 Ollama / LM Studio / llama.cpp / Infinity Server
// - POST /v1/chat/completions 透传（支持流式），后端按探测结果或环境变量选择
// - GET  /health              当前生效的后端
// 环境变量：MODEL_GATEWAY_PORT（默认 8788）、MODEL_GATEWAY_BASE_URL、MODEL_GATEWAY_API_KEY
import http from 'node:http';

const PORT = Number(process.env.MODEL_GATEWAY_PORT || 8788);
const CANDIDATES = [
  { id: 'ollama', name: 'Ollama', base: 'http://127.0.0.1:11434/v1' },
  { id: 'lmstudio', name: 'LM Studio', base: 'http://127.0.0.1:1234/v1' },
  { id: 'llamacpp', name: 'llama.cpp', base: 'http://127.0.0.1:8080/v1' },
  { id: 'infinityserver', name: 'Infinity Server', base: 'http://127.0.0.1:7621/v1' },
  { id: 'vllm', name: 'vLLM', base: 'http://127.0.0.1:8000/v1' },
];

const explicitBase = (process.env.MODEL_GATEWAY_BASE_URL || '').replace(/\/+$/, '');
const explicitKey = process.env.MODEL_GATEWAY_API_KEY || '';
let detected = explicitBase ? { id: 'env', name: '环境变量', base: explicitBase } : null;

function cors(res) {
  res.setHeader('Access-Control-Allow-Origin', '*');
  res.setHeader('Access-Control-Allow-Headers', 'content-type, authorization, x-infinity-key');
  res.setHeader('Access-Control-Allow-Methods', 'GET, POST, OPTIONS');
}

function send(res, status, data) {
  cors(res);
  res.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' });
  res.end(JSON.stringify(data));
}

async function probe(item, timeout = 1200) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeout);
  try {
    const response = await fetch(`${item.base}/models`, { signal: controller.signal });
    if (!response.ok) return null;
    const payload = await response.json().catch(() => null);
    const models = Array.isArray(payload && payload.data) ? payload.data.map((entry) => entry.id).filter(Boolean) : [];
    return { ...item, models };
  } catch {
    return null;
  } finally {
    clearTimeout(timer);
  }
}

async function detect(force = false) {
  if (detected && !force) return detected;
  if (explicitBase) {
    detected = { id: 'env', name: '环境变量', base: explicitBase, models: [] };
    return detected;
  }
  const results = await Promise.all(CANDIDATES.map((item) => probe(item)));
  detected = results.find(Boolean) || null;
  return detected;
}

const server = http.createServer(async (req, res) => {
  const url = new URL(req.url, `http://127.0.0.1:${PORT}`);
  cors(res);
  if (req.method === 'OPTIONS') {
    res.writeHead(204);
    res.end();
    return;
  }

  if (url.pathname === '/health') {
    const backend = await detect(true);
    return send(res, 200, { ok: Boolean(backend), port: PORT, backend: backend ? { id: backend.id, name: backend.name, base: backend.base } : null });
  }

  if (url.pathname === '/v1/models') {
    const backend = await detect();
    if (!backend) return send(res, 409, { error: { message: '本机没有可用的模型后端（Ollama / LM Studio / llama.cpp / vLLM 均未响应）' } });
    try {
      const response = await fetch(`${backend.base}/models`);
      const payload = await response.json();
      detected.models = (payload.data || []).map((entry) => entry.id);
      return send(res, 200, { object: 'list', data: payload.data || [], backend: { id: backend.id, name: backend.name } });
    } catch (error) {
      return send(res, 502, { error: { message: String(error && error.message ? error.message : error) } });
    }
  }

  if (url.pathname === '/v1/chat/completions' && req.method === 'POST') {
    const backend = await detect();
    if (!backend) return send(res, 409, { error: { message: '本机没有可用的模型后端' } });
    let body = '';
    for await (const chunk of req) body += chunk;
    const upstream = await fetch(`${backend.base}/chat/completions`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        ...(explicitKey ? { Authorization: `Bearer ${explicitKey}` } : {}),
        ...(req.headers.authorization ? { Authorization: req.headers.authorization } : {}),
      },
      body,
    });
    res.writeHead(upstream.status, {
      'Content-Type': upstream.headers.get('content-type') || 'application/json; charset=utf-8',
      'Cache-Control': 'no-store',
      'Access-Control-Allow-Origin': '*',
    });
    if (upstream.body) {
      for await (const chunk of upstream.body) res.write(chunk);
    }
    res.end();
    return;
  }

  send(res, 404, { error: { message: 'unknown route' } });
});

server.listen(PORT, '127.0.0.1', () => {
  console.log(`model gateway on http://127.0.0.1:${PORT}`);
});
