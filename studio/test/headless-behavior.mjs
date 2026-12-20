/*
 * headless-behavior.mjs - 在真实 Chromium 里做行为断言（不是"能挂载"，是"点了真的有结果"）：
 *   1. Office：写入数值 + 公式，验证求值。
 *   2. PaintCraft：画笔落笔后画布像素改变，撤销后回退。
 *   3. MediaCraft：文字片段可以创建并出现在时间线上。
 *   4. CodeCraft：编辑内容后保存把编辑器内容写回磁盘。
 * 每个检查用独立页面，避免相互污染与内存累计。
 *   node studio/test/headless-behavior.mjs
 */
import path from 'node:path';
import url from 'node:url';
import fs from 'node:fs';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const HERE = path.dirname(url.fileURLToPath(import.meta.url));
const STUDIO = path.join(HERE, '..');
const INDEX = url.pathToFileURL(path.join(STUDIO, 'renderer', 'index.html')).href;

const loadPlaywright = () => {
  const candidates = [];
  try { candidates.push(require('node:child_process').execSync('npm root -g', { encoding: 'utf8', shell: true }).trim()); } catch { /* 忽略 */ }
  const appData = process.env.APPDATA || path.join(process.env.USERPROFILE || '', 'AppData', 'Roaming');
  candidates.push(path.join(appData, 'npm', 'node_modules'));
  for (const root of candidates) {
    const target = path.join(root, 'playwright-core');
    if (fs.existsSync(target)) return require(target);
  }
  return null;
};

const findChrome = () => {
  const home = process.env.USERPROFILE || process.env.HOME;
  const root = path.join(home, 'AppData', 'Local', 'ms-playwright');
  if (!fs.existsSync(root)) return null;
  for (const entry of fs.readdirSync(root)) {
    if (!entry.startsWith('chromium_headless_shell-')) continue;
    const exe = path.join(root, entry, 'chrome-headless-shell-win64', 'chrome-headless-shell.exe');
    if (fs.existsSync(exe)) return exe;
  }
  return null;
};

const stub = () => {
  const noop = () => {};
  window.__writes = [];
  window.studio = {
    info: async () => ({ version: '0.0.0-behavior', platform: 'win32' }),
    readText: async () => '',
    readBase64: async () => '',
    writeText: async (filePath, text) => { window.__writes.push({ filePath, text }); return true; },
    writeBase64: async () => true,
    listTree: async () => window.__tree || [],
    readText: async (filePath) => `// ${filePath}\nconst answer = 42;\n`,
    openExternal: async () => true,
    runProcess: async () => ({ ok: true, id: 'behavior-1' }),
    stopProcess: async () => true,
    esxRequest: async () => ({ ok: false, status: 0, body: '' }),
    debugList: async () => ({ ok: false }),
    onProcessOutput: () => noop,
    onProcessExit: () => noop,
  };
  window.__errors = [];
  window.addEventListener('error', (event) => window.__errors.push(String(event.message)));
  window.HTMLMediaElement.prototype.play = () => Promise.resolve();
  window.HTMLMediaElement.prototype.pause = () => {};
};

const cases = [
  {
    name: 'Office 公式求值',
    async run() {
      const host = document.createElement('div');
      host.style.cssText = 'position:fixed;left:0;top:0;width:1000px;height:700px;';
      document.body.appendChild(host);
      window.mountOfficeCraft(host);
      [...host.querySelectorAll('.oc-tab')].find((node) => node.dataset.mode === 'sheet').click();
      const fx = host.querySelector('#oc-fx');
      const grid = host.querySelector('.oc-grid');
      const setCell = (r, c, value) => {
        grid.querySelector(`td[data-r="${r}"][data-c="${c}"]`).dispatchEvent(new MouseEvent('mousedown', { bubbles: true, button: 0 }));
        fx.value = value;
        fx.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }));
      };
      setCell(0, 0, '10');
      setCell(1, 0, '32');
      setCell(2, 0, '=A1+A2');
      setCell(3, 0, '=SUM(A1:A2)*2');
      const a3 = grid.querySelector('td[data-r="2"][data-c="0"]').textContent.trim();
      const a4 = grid.querySelector('td[data-r="3"][data-c="0"]').textContent.trim();
      host.remove();
      return { ok: a3 === '42' && a4 === '84', detail: `A3=${a3} A4=${a4}` };
    },
  },
  {
    name: 'PaintCraft 画笔与撤销',
    async run() {
      const host = document.createElement('div');
      host.style.cssText = 'position:fixed;left:0;top:0;width:1000px;height:700px;';
      document.body.appendChild(host);
      window.mountPaintCraft(host);
      const view = host.querySelector('#pc-canvas');
      const ctx = view.getContext('2d');
      const ink = () => {
        const data = ctx.getImageData(0, 0, Math.min(400, view.width), Math.min(400, view.height)).data;
        let sum = 0;
        for (let i = 0; i < data.length; i += 400) sum += data[i] + data[i + 1] + data[i + 2];
        return sum;
      };
      const before = ink();
      const bounds = view.getBoundingClientRect();
      const opts = { bubbles: true, clientX: bounds.left + 80, clientY: bounds.top + 80, pointerId: 1, button: 0, buttons: 1 };
      view.dispatchEvent(new PointerEvent('pointerdown', opts));
      view.dispatchEvent(new PointerEvent('pointermove', { ...opts, clientX: bounds.left + 260, clientY: bounds.top + 200 }));
      view.dispatchEvent(new PointerEvent('pointerup', { ...opts, buttons: 0 }));
      const after = ink();
      host.querySelector('#pc-undo').click();
      await new Promise((resolve) => setTimeout(resolve, 600));
      const undone = ink();
      host.remove();
      return { ok: after !== before && undone === before, detail: `alpha 采样 ${before} → ${after} → 撤销 ${undone}` };
    },
  },
  {
    name: 'MediaCraft 文字片段',
    async run() {
      const host = document.createElement('div');
      host.style.cssText = 'position:fixed;left:0;top:0;width:1000px;height:700px;';
      document.body.appendChild(host);
      window.mountMediaCraft(host);
      const before = host.querySelectorAll('.mc-clip').length;
      const button = host.querySelector('#mc-text');
      if (!button) { host.remove(); return { ok: false, detail: '找不到新建文字按钮' }; }
      button.click();
      const after = host.querySelectorAll('.mc-clip').length;
      host.remove();
      return { ok: after === before + 1, detail: `片段 ${before} → ${after}` };
    },
  },
  {
    name: 'CodeCraft Ctrl+Shift+L 多光标选中',
    async run() {
      const host = document.createElement('div');
      host.style.cssText = 'position:fixed;left:0;top:0;width:1000px;height:700px;';
      document.body.appendChild(host);
      window.mountCodeCraft(host);
      const code = host.querySelector('#code');
      code.value = 'let alice = 1;\nlet bob = alice + alice;\nconsole.log(alice);\n';
      code.dispatchEvent(new Event('input', { bubbles: true }));
      const start = code.value.indexOf('alice');
      code.setSelectionRange(start, start);
      code.dispatchEvent(new KeyboardEvent('keydown', { key: 'L', ctrlKey: true, shiftKey: true, bubbles: true }));
      await new Promise((resolve) => setTimeout(resolve, 40));
      const toastEl = document.querySelector('#toast');
      const text = toastEl ? (toastEl.textContent || '') : '';
      host.remove();
      return { ok: /已选中 4 处 alice/.test(text), detail: `提示：${text || "（无提示）"}` };
    },
  },
  {
    name: 'CodeCraft 通过内嵌选择器打开文件',
    async run() {
      window.__tree = [{ name: 'demo.js', path: 'C:\\\\demo\\\\demo.js', dir: false }];
      const host = document.createElement('div');
      host.style.cssText = 'position:fixed;left:0;top:0;width:1000px;height:700px;';
      document.body.appendChild(host);
      window.mountCodeCraft(host);
      host.querySelector('#open-file').click();
      await new Promise((resolve) => setTimeout(resolve, 200));
      const row = document.querySelector('.fd-row.file');
      if (!row) { host.remove(); return { ok: false, detail: '选择器没有列出文件' }; }
      row.click();
      const confirm = document.querySelector('#fd-confirm');
      if (confirm) confirm.click();
      await new Promise((resolve) => setTimeout(resolve, 200));
      const code = host.querySelector('#code');
      const opened = code.value.includes('const answer = 42');
      const tabs = host.querySelectorAll('.tab').length;
      host.remove();
      return { ok: opened && tabs === 1, detail: `编辑器内容命中=${opened} 标签数=${tabs}` };
    },
  },
  {
    name: 'VMCraft 切换 Workstation 后列表渲染',
    async run() {
      const host = document.createElement('div');
      host.style.cssText = 'position:fixed;left:0;top:0;width:1000px;height:700px;';
      document.body.appendChild(host);
      window.mountVmCraft(host);
      await new Promise((resolve) => setTimeout(resolve, 400));
      const providers = [...host.querySelectorAll('.vm-provider')];
      const ws = providers.find((node) => node.dataset.provider === 'ws');
      if (ws) ws.click();
      await new Promise((resolve) => setTimeout(resolve, 500));
      const env = host.querySelector('#vm-env');
      const empty = host.querySelector('.vm-empty, .vm-empty-small, .vm-item');
      host.remove();
      return { ok: Boolean(env && empty), detail: `环境行=${env ? env.textContent.trim().slice(0, 24) : '无'} 列表区=${Boolean(empty)}` };
    },
  },

  {
    name: 'Office 填充柄拖拽产生等差序列',
    async run() {
      const host = document.createElement('div');
      host.style.cssText = 'position:fixed;left:0;top:0;width:1000px;height:700px;';
      document.body.appendChild(host);
      window.mountOfficeCraft(host);
      [...host.querySelectorAll('.oc-tab')].find((node) => node.dataset.mode === 'sheet').click();
      const fx = host.querySelector('#oc-fx');
      const grid = host.querySelector('.oc-grid');
      const setCell = (r, c, value) => {
        grid.querySelector(`td[data-r="${r}"][data-c="${c}"]`).dispatchEvent(new MouseEvent('mousedown', { bubbles: true, button: 0 }));
        fx.value = value;
        fx.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }));
      };
      setCell(0, 0, '10');
      setCell(1, 0, '12');
      /* 选中 A1:A2，拖填充柄到 A4 */
      grid.querySelector('td[data-r="0"][data-c="0"]').dispatchEvent(new MouseEvent('mousedown', { bubbles: true, button: 0 }));
      grid.querySelector('td[data-r="1"][data-c="0"]').dispatchEvent(new MouseEvent('mousedown', { bubbles: true, button: 0, shiftKey: true }));
      const handle = host.querySelector('.oc-fill');
      if (!handle) { host.remove(); return { ok: false, detail: '填充柄没有渲染' }; }
      const rect = handle.getBoundingClientRect();
      const targetCell = grid.querySelector('td[data-r="3"][data-c="0"]');
      const targetRect = targetCell.getBoundingClientRect();
      handle.dispatchEvent(new MouseEvent('mousedown', { bubbles: true, clientX: rect.left + 2, clientY: rect.top + 2, button: 0 }));
      document.dispatchEvent(new MouseEvent('mousemove', { bubbles: true, clientX: targetRect.left + 5, clientY: targetRect.top + 5 }));
      document.dispatchEvent(new MouseEvent('mouseup', { bubbles: true }));
      await new Promise((resolve) => setTimeout(resolve, 80));
      const read = (r) => grid.querySelector(`td[data-r="${r}"][data-c="0"]`).textContent.trim();
      const values = [read(0), read(1), read(2), read(3)];
      host.remove();
      return { ok: values[2] === '14' && values[3] === '16', detail: `A1:A4 = ${values.join(', ')}` };
    },
  },
  {
    name: 'Office 插入图表生成画布',
    async run() {
      const host = document.createElement('div');
      host.style.cssText = 'position:fixed;left:0;top:0;width:1000px;height:700px;';
      document.body.appendChild(host);
      window.mountOfficeCraft(host);
      [...host.querySelectorAll('.oc-tab')].find((node) => node.dataset.mode === 'sheet').click();
      const fx = host.querySelector('#oc-fx');
      const grid = host.querySelector('.oc-grid');
      const setCell = (r, c, value) => {
        grid.querySelector(`td[data-r="${r}"][data-c="${c}"]`).dispatchEvent(new MouseEvent('mousedown', { bubbles: true, button: 0 }));
        fx.value = value;
        fx.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }));
      };
      setCell(0, 0, '3'); setCell(1, 0, '7'); setCell(2, 0, '5');
      const chartButton = [...host.querySelectorAll('.oc-rbtn')].find((node) => node.textContent.includes('图表'));
      if (!chartButton) { host.remove(); return { ok: false, detail: '功能区没有图表按钮' }; }
      chartButton.click();
      await new Promise((resolve) => setTimeout(resolve, 60));
      const canvas = host.querySelector('#oc-chart-canvas');
      const kinds = host.querySelectorAll('[data-kind]').length;
      host.remove();
      return { ok: Boolean(canvas) && kinds >= 7, detail: `画布=${Boolean(canvas)} 图表类型按钮=${kinds}` };
    },
  },
  {
    name: 'PaintCraft 新建图层与锁定保护',
    async run() {
      const host = document.createElement('div');
      host.style.cssText = 'position:fixed;left:0;top:0;width:1000px;height:700px;';
      document.body.appendChild(host);
      window.mountPaintCraft(host);
      const before = host.querySelectorAll('.pc-layer').length;
      host.querySelector('#pc-add-layer').click();
      const after = host.querySelectorAll('.pc-layer').length;
      const lock = host.querySelector('.pc-lock');
      if (!lock) { host.remove(); return { ok: false, detail: '图层没有锁按钮' }; }
      lock.click();
      const view = host.querySelector('#pc-canvas');
      const bounds = view.getBoundingClientRect();
      view.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true, clientX: bounds.left + 40, clientY: bounds.top + 40, pointerId: 1, button: 0, buttons: 1 }));
      const toastEl = document.querySelector('#toast');
      const msg = toastEl ? toastEl.textContent : '';
      host.remove();
      return { ok: after === before + 1 && msg.includes('锁定'), detail: `图层 ${before}→${after}，锁定提示：${msg || '无'}` };
    },
  },
  {
    name: 'MediaCraft 片段右键菜单提供分割/复制/静音/删除',
    async run() {
      const host = document.createElement('div');
      host.style.cssText = 'position:fixed;left:0;top:0;width:1000px;height:700px;';
      document.body.appendChild(host);
      window.mountMediaCraft(host);
      host.querySelector('#mc-text').click();
      await new Promise((resolve) => setTimeout(resolve, 80));
      const clipEl = host.querySelector('.mc-clip');
      if (!clipEl) { host.remove(); return { ok: false, detail: '没有片段' }; }
      const rect = clipEl.getBoundingClientRect();
      clipEl.dispatchEvent(new MouseEvent('contextmenu', { bubbles: true, cancelable: true, clientX: rect.left + 4, clientY: rect.top + 4 }));
      await new Promise((resolve) => setTimeout(resolve, 80));
      const items = [...document.querySelectorAll('.mc-ctx-item')].map((node) => node.dataset.act);
      const wanted = ['split', 'duplicate', 'mute', 'delete'];
      const ok = wanted.every((act) => items.includes(act));
      document.querySelectorAll('.mc-ctx').forEach((node) => node.remove());
      host.remove();
      return { ok, detail: `菜单项：${items.join(', ') || '（空）'}` };
    },
  },


];

const run = async () => {
  const playwright = loadPlaywright();
  const chromePath = findChrome();
  if (!playwright || !chromePath) { console.error('缺少 playwright-core 或 headless chromium，跳过行为测试'); process.exit(0); }
  const browser = await playwright.chromium.launch({ executablePath: chromePath, headless: true, args: ['--disable-gpu', '--no-sandbox', '--js-flags=--max-old-space-size=512'] });
  let failed = 0;
  for (const item of cases) {
    console.log("RUN " + item.name);
    const context = await browser.newContext({ viewport: { width: 1100, height: 760 } });
    const page = await context.newPage();
    const errors = [];
    page.on('pageerror', (error) => errors.push(error.message));
    await page.addInitScript(stub);
    try {
      await page.goto(INDEX, { waitUntil: 'domcontentloaded', timeout: 15000 });
      await page.waitForTimeout(120);
      const fnSource = item.run.toString().replace('async run(', 'async function(');
      const timeout = new Promise((resolve) => setTimeout(() => resolve({ ok: false, detail: "用例超时 20s" }), 20000));
      const outcome = await Promise.race([timeout, page.evaluate(`(${fnSource})()`)]);
      const ok = outcome && outcome.ok;
      if (!ok) failed += 1;
      console.log(`${ok ? 'PASS' : 'FAIL'} ${item.name} · ${outcome ? outcome.detail : '无结果'}`);
      if (errors.length) console.log(`     页面异常：${errors.slice(0, 3).join(' | ')}`);
    } catch (error) {
      failed += 1;
      console.log(`FAIL ${item.name} · ${String(error.message || error).slice(0, 160)}`);
    } finally {
      await context.close();
    }
  }
  await browser.close();
  if (failed) process.exitCode = 1;
  else console.log('行为测试全部通过');
};

run().catch((error) => { console.error('行为测试异常：' + (error.message || error)); process.exitCode = 1; });
