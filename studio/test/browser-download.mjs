/*
 * browser-download.mjs - 在真实 Chromium 里跑 WebViewer 的下载引擎：
 * 用本地静态服务托管渲染层（file:// 页面会被 Private Network Access 拦掉，
 * 托管成 http 才是可信来源），再从另一个端口下载支持 Range 的文件：
 * 第一次中途断开（模拟暂停），第二次带 Range 续传，最终字节与源文件 SHA-256 一致。
 *   node studio/test/browser-download.mjs
 */
import http from 'node:http';
import crypto from 'node:crypto';
import path from 'node:path';
import url from 'node:url';
import fs from 'node:fs';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const HERE = path.dirname(url.fileURLToPath(import.meta.url));
const STUDIO = path.join(HERE, '..');

const loadPlaywright = () => {
  const candidates = [];
  try { candidates.push(require('node:child_process').execSync('npm root -g', { encoding: 'utf8', shell: true }).trim()); } catch { /* 忽略 */ }
  candidates.push(path.join(process.env.APPDATA || '', 'npm', 'node_modules'));
  for (const root of candidates) {
    const target = path.join(root, 'playwright-core');
    if (fs.existsSync(target)) return require(target);
  }
  return null;
};

const findChrome = () => {
  const root = path.join(process.env.USERPROFILE || '', 'AppData', 'Local', 'ms-playwright');
  if (!fs.existsSync(root)) return null;
  for (const entry of fs.readdirSync(root)) {
    if (!entry.startsWith('chromium_headless_shell-')) continue;
    const exe = path.join(root, entry, 'chrome-headless-shell-win64', 'chrome-headless-shell.exe');
    if (fs.existsSync(exe)) return exe;
  }
  return null;
};

const MIME = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8' };

const staticServer = http.createServer((req, res) => {
  const clean = decodeURIComponent(req.url.split('?')[0]);
  const filePath = path.join(STUDIO, clean.replace(/^\//, ''));
  if (!filePath.startsWith(STUDIO) || !fs.existsSync(filePath) || fs.statSync(filePath).isDirectory()) {
    res.writeHead(404).end('not found');
    return;
  }
  res.writeHead(200, { 'Content-Type': MIME[path.extname(filePath)] || 'application/octet-stream' });
  res.end(fs.readFileSync(filePath));
});

const payload = crypto.randomBytes(1024 * 1024 + 333);
let rangeRequests = 0;

const downloadServer = http.createServer((req, res) => {
  const headers = {
    'Access-Control-Allow-Origin': '*',
    'Access-Control-Expose-Headers': 'Content-Length,Content-Range',
  };
  const range = req.headers.range;
  if (!range) {
    res.writeHead(200, { 'Content-Length': payload.length, 'Content-Type': 'application/octet-stream', ...headers });
    /* 分块慢速发送，好让页面在中途 abort 时确实只收到一部分 */
    const CHUNK = 64 * 1024;
    let offset = 0;
    const timer = setInterval(() => {
      if (offset >= payload.length) { clearInterval(timer); res.end(); return; }
      const slice = payload.subarray(offset, Math.min(offset + CHUNK, payload.length));
      offset += slice.length;
      if (!res.write(slice)) return;
    }, 8);
    res.on('close', () => clearInterval(timer));
    return;
  }
  rangeRequests += 1;
  const start = Number(/bytes=(\d+)-/.exec(range)[1]);
  const body = payload.subarray(start);
  res.writeHead(206, {
    'Content-Length': body.length,
    'Content-Range': `bytes ${start}-${payload.length - 1}/${payload.length}`,
    'Content-Type': 'application/octet-stream',
    ...headers,
  });
  res.end(body);
});

const run = async () => {
  const playwright = loadPlaywright();
  const chromePath = findChrome();
  if (!playwright || !chromePath) { console.error('缺少 playwright-core 或 headless chromium，跳过'); process.exit(0); }
  await new Promise((resolve) => staticServer.listen(0, '127.0.0.1', resolve));
  await new Promise((resolve) => downloadServer.listen(0, '127.0.0.1', resolve));
  const pageUrl = `http://127.0.0.1:${staticServer.address().port}/renderer/index.html`;
  const fileUrl = `http://127.0.0.1:${downloadServer.address().port}/payload.bin`;

  const browser = await playwright.chromium.launch({ executablePath: chromePath, headless: true, args: ['--disable-gpu', '--no-sandbox', '--disable-features=LocalNetworkAccessChecks,PrivateNetworkAccessSendPreflights,BlockInsecurePrivateNetworkRequests'] });
  const page = await browser.newPage();
  const errors = [];
  page.on('pageerror', (error) => errors.push(error.message));
  await page.addInitScript(() => {
    const noop = () => {};
    window.studio = {
      info: async () => ({ version: 'dl' }), readText: async () => '', readBase64: async () => '',
      writeText: async () => true, writeBase64: async () => true, listTree: async () => [], openExternal: async () => true,
      runProcess: async () => ({ ok: true, id: 'd' }), stopProcess: async () => true,
      esxRequest: async () => ({ ok: false, status: 0, body: '' }), debugList: async () => ({ ok: false }),
      onProcessOutput: () => noop, onProcessExit: () => noop,
    };
  });
  await page.goto(pageUrl, { waitUntil: 'domcontentloaded' });

  const outcome = await page.evaluate(async (url) => {
    const engine = window.DownloadEngine;
    if (!engine) return { ok: false, detail: '页面里没有 DownloadEngine' };
    const task = engine.createTask(url, 'payload.bin');
    /* 真实暂停：收到 300KB 就 abort，和界面上点「暂停」完全同一条路径。 */
    let paused = false;
    try {
      await engine.transfer(task, {
        throttleMs: 0,
        onProgress: (current) => {
          if (!paused && current.received >= 300 * 1024) {
            paused = true;
            current.controller.abort();
          }
        },
      });
    } catch {
      /* abort 会以异常结束，这里就是暂停点 */
    }
    const partial = task.received;
    task.state = 'paused';
    task.controller = new AbortController();
    const buffer = await engine.transfer(task, { throttleMs: 0 });
    const digest = async (data) => {
      const hash = await crypto.subtle.digest('SHA-256', data);
      return [...new Uint8Array(hash)].map((byte) => byte.toString(16).padStart(2, '0')).join('');
    };
    const sourceBytes = new Uint8Array(await (await fetch(url)).arrayBuffer());
    return {
      ok: paused && partial > 0 && partial < buffer.length,
      detail: `暂停于 ${partial} 字节，续传后 ${buffer.length} 字节`,
      hash: await digest(buffer),
      sourceHash: await digest(sourceBytes),
      total: buffer.length,
    };
  }, fileUrl);

  await browser.close();
  staticServer.close();
  downloadServer.close();

  const hashOk = outcome.hash === outcome.sourceHash && outcome.total === payload.length;
  if (outcome.ok && hashOk && rangeRequests > 0) {
    console.log(`PASS 浏览器内下载续传 · ${outcome.detail}，SHA-256 一致，Range 请求 ${rangeRequests} 次`);
  } else {
    console.log(`FAIL 浏览器内下载续传 · ${outcome.detail} 哈希一致=${hashOk} Range 请求=${rangeRequests}`);
    process.exitCode = 1;
  }
  if (errors.length) { console.error('页面异常：' + errors.join(' | ')); process.exitCode = 1; }
};

run().catch((error) => { console.error('下载测试异常：' + (error.message || error)); staticServer.close(); downloadServer.close(); process.exitCode = 1; });
