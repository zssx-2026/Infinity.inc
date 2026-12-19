/*
 * headless-smoke.mjs - 用真正的 Chromium（headless，无窗口）把七个组件各挂载一次，
 * 抓运行期异常并断言关键节点存在。这是"界面能跑"的机器证据，而不是语法检查。
 *   node studio/test/headless-smoke.mjs
 */
import path from 'node:path';
import url from 'node:url';
import fs from 'node:fs';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const loadPlaywright = () => {
  const os = require('node:os');
  const candidates = [];
  try {
    candidates.push(require('node:child_process').execSync('npm root -g', { encoding: 'utf8', shell: true }).trim());
  } catch { /* 忽略 */ }
  const appData = process.env.APPDATA || path.join(os.homedir(), 'AppData', 'Roaming');
  candidates.push(path.join(appData, 'npm', 'node_modules'));
  for (const root of candidates) {
    const target = path.join(root, 'playwright-core');
    if (fs.existsSync(target)) return require(target);
  }
  return null;
};
const playwright = loadPlaywright();

const HERE = path.dirname(url.fileURLToPath(import.meta.url));
const STUDIO = path.join(HERE, '..');
const INDEX = url.pathToFileURL(path.join(STUDIO, 'renderer', 'index.html')).href;

const home = process.env.USERPROFILE || process.env.HOME;
const candidates = [
  path.join(home, 'AppData', 'Local', 'ms-playwright'),
];
const findChrome = () => {
  for (const root of candidates) {
    if (!fs.existsSync(root)) continue;
    for (const entry of fs.readdirSync(root)) {
      if (!entry.startsWith('chromium_headless_shell-')) continue;
      const exe = path.join(root, entry, 'chrome-headless-shell-win64', 'chrome-headless-shell.exe');
      if (fs.existsSync(exe)) return exe;
      const alt = path.join(root, entry, 'chrome-win', 'chrome.exe');
      if (fs.existsSync(alt)) return alt;
    }
  }
  return null;
};

const COMPONENTS = [
  ['codecraft', 'mountCodeCraft', '.wb'],
  ['webviewer', 'mountWebViewer', '.bv, .bv-bar'],
  ['mediacraft', 'mountMediaCraft', '.mc, .mc-body'],
  ['paintcraft', 'mountPaintCraft', '.pc'],
  ['office', 'mountOfficeCraft', '.oc'],
  ['vmcraft', 'mountVmCraft', '.vm'],
  ['installer', 'mountInstaller', '.ic'],
];

const buildStub = () => {
  const noop = () => {};
  window.studio = {
    info: async () => ({ version: '0.0.0-smoke', platform: 'win32' }),
    readText: async () => '',
    readBase64: async () => '',
    writeText: async () => true,
    writeBase64: async () => true,
    listTree: async () => [],
    openExternal: async () => true,
    runProcess: async () => ({ ok: true, id: 'smoke-1' }),
    stopProcess: async () => true,
    esxRequest: async () => ({ ok: false, status: 0, body: '' }),
    debugList: async () => ({ ok: false }),
    onProcessOutput: () => noop,
    onProcessExit: () => noop,
  };
  window.__smokeErrors = [];
  window.addEventListener('error', (event) => window.__smokeErrors.push(String(event.message)));
  window.addEventListener('unhandledrejection', (event) => window.__smokeErrors.push('rejection: ' + String(event.reason && event.reason.message || event.reason)));
  window.HTMLMediaElement.prototype.play = () => Promise.resolve();
  window.HTMLMediaElement.prototype.pause = () => {};
  const originalGetContext = window.HTMLCanvasElement.prototype.getContext;
  window.HTMLCanvasElement.prototype.getContext = function patched(type, attrs) {
    if (type === '2d') {
      const ctx = originalGetContext.call(this, type, attrs);
      if (ctx && !ctx.__patched) {
        ctx.__patched = true;
        const noopCall = () => {};
        for (const key of ['fillText', 'strokeText', 'drawImage', 'putImageData', 'getImageData']) {
          if (typeof ctx[key] === 'function' && key !== 'getImageData') ctx[key] = noopCall;
        }
        ctx.getImageData = function () { return { data: new Uint8ClampedArray(4), width: 1, height: 1 }; };
      }
      return ctx;
    }
    return null;
  };
};

const run = async () => {
  const chromePath = findChrome();
  if (!chromePath) { console.error('找不到 headless chromium，跳过运行期冒烟'); process.exit(0); }
  const browser = await playwright.chromium.launch({ executablePath: chromePath, headless: true, args: ['--disable-gpu', '--no-sandbox'] });
  const page = await browser.newPage();
  const consoleErrors = [];
  page.on('console', (message) => { if (message.type() === 'error') consoleErrors.push(message.text()); });
  page.on('pageerror', (error) => consoleErrors.push('pageerror: ' + error.message));
  await page.addInitScript(buildStub);
  await page.goto(INDEX, { waitUntil: 'load' });

  const results = [];
  for (const [id, mounter, selector] of COMPONENTS) {
    const outcome = await page.evaluate(([componentId, fnName, sel]) => {
      const host = document.createElement('div');
      host.style.cssText = 'position:fixed;left:0;top:0;width:1280px;height:800px;overflow:hidden;';
      document.body.appendChild(host);
      const before = window.__smokeErrors.length;
      try {
        window[fnName](host);
      } catch (error) {
        host.remove();
        return { ok: false, reason: String(error && error.message || error) };
      }
      const found = Boolean(host.querySelector(sel));
      const html = host.innerHTML.length;
      const errors = window.__smokeErrors.slice(before);
      host.remove();
      return { ok: found && errors.length === 0, reason: errors[0] || (found ? '' : 'selector ' + sel + ' missing'), html, errors };
    }, [id, mounter, selector]);
    results.push({ id, ...outcome });
  }

  await browser.close();
  const failed = results.filter((item) => !item.ok);
  for (const item of results) {
    console.log(`${item.ok ? 'PASS' : 'FAIL'} ${item.id} ${item.ok ? item.html + ' 字节 DOM' : item.reason}`);
  }
  if (failed.length || consoleErrors.length) {
    if (consoleErrors.length) console.error('控制台错误：\n  ' + consoleErrors.slice(0, 6).join('\n  '));
    process.exitCode = 1;
  } else {
    console.log('运行期冒烟通过：七个组件在真实 Chromium 里全部挂载成功，无异常');
  }
};

run().catch((error) => { console.error('冒烟失败：' + (error.message || error)); process.exitCode = 1; });
