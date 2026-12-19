/*
 * 用真实 HTTP 服务器验证下载引擎的 Range 续传：
 * 第一次连接在中途被中断（模拟网络断开/暂停），第二次带 Range 继续，
 * 最终字节必须与源文件逐字节一致。
 *
 *   node studio/test/download-resume.mjs
 */
import http from 'node:http';
import crypto from 'node:crypto';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const engine = require('../renderer/download-engine.js');

const payload = crypto.randomBytes(2 * 1024 * 1024 + 777);
let served = 0;

const server = http.createServer((req, res) => {
  const range = req.headers.range;
  served += 1;
  if (!range) {
    res.writeHead(200, { 'Content-Length': payload.length, 'Content-Type': 'application/octet-stream' });
    /* 故意只发一半就断开，模拟传输中断。 */
    res.write(payload.subarray(0, 600 * 1024));
    setTimeout(() => res.destroy(), 40);
    return;
  }
  const start = Number(/bytes=(\d+)-/.exec(range)[1]);
  const body = payload.subarray(start);
  res.writeHead(206, {
    'Content-Length': body.length,
    'Content-Range': `bytes ${start}-${payload.length - 1}/${payload.length}`,
    'Content-Type': 'application/octet-stream',
  });
  res.end(body);
});

const run = async () => {
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  const port = server.address().port;
  const url = `http://127.0.0.1:${port}/payload.bin`;

  const task = engine.createTask(url, 'payload.bin');
  let failed = false;
  try {
    await engine.transfer(task, { throttleMs: 0 });
  } catch {
    failed = true;
  }
  const firstBytes = task.received;
  if (!failed) throw new Error('第一次连接应当因为中断而失败');
  if (firstBytes <= 0) throw new Error('中断前应当已收到部分字节');
  if (firstBytes >= payload.length) throw new Error('第一次连接不应拿到全部字节');

  task.controller = new AbortController();
  const buffer = await engine.transfer(task, { throttleMs: 0 });
  const digest = (data) => crypto.createHash('sha256').update(data).digest('hex');
  if (digest(Buffer.from(buffer)) !== digest(payload)) {
    throw new Error(`续传结果与原始文件不一致（收到 ${buffer.length} / 期望 ${payload.length}）`);
  }
  if (served < 2) throw new Error('第二次请求没有发生，Range 续传未被验证');
  console.log(`通过：中断于 ${firstBytes} 字节，Range 续传后 ${buffer.length} 字节，SHA-256 一致`);
  server.close();
};

run().catch((error) => {
  console.error('失败：' + (error.message || error));
  server.close();
  process.exitCode = 1;
});
