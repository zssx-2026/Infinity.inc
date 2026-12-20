// Infinity Studio 运行时主进程：窗口、原生对话框、本地文件读写、组件窗口。
const { app, BrowserWindow, ipcMain, dialog, shell, Menu } = require('electron');
const { spawn } = require('node:child_process');
const fs = require('node:fs');
const fsp = require('node:fs/promises');
const path = require('node:path');
const os = require('node:os');
const https = require('node:https');
const http = require('node:http');

let mainWindow = null;

dialog.showErrorBox = () => {};
process.on('uncaughtException', (error) => { console.error('[studio] uncaught', error); });
process.on('unhandledRejection', (error) => { console.error('[studio] rejection', error); });

function createWindow() {
  mainWindow = new BrowserWindow({
    width: 1360,
    height: 860,
    minWidth: 960,
    minHeight: 640,
    title: 'Infinity Studio',
    backgroundColor: '#101014',
    autoHideMenuBar: true,
    webPreferences: {
      preload: path.join(__dirname, 'preload.js'),
      contextIsolation: true,
      nodeIntegration: false,
      webviewTag: true,
      plugins: true,
    },
  });
  mainWindow.loadFile(path.join(__dirname, 'renderer', 'index.html'));
  mainWindow.on('closed', () => { mainWindow = null; });
}

const PROJECT_FILTERS = [
  { name: 'Infinity Studio 项目', extensions: ['is-ccp', 'is-ccpx', 'is-pcp', 'is-pcpx', 'is-vcp', 'is-vcpx', 'is-picp', 'is-3dcp', 'is-acp', 'is-aucp', 'is-gcp', 'is-aicp'] },
];

/* 网页里点下载链接时，交给主进程落盘：目录由渲染进程设置，未设置则用系统「下载」目录。 */
let downloadDir = null;
ipcMain.handle('downloads:setDir', (_event, dir) => {
  downloadDir = typeof dir === 'string' && dir.trim() ? dir.trim() : null;
  return downloadDir;
});

app.whenReady().then(() => {
  const { session } = require('electron');
  session.defaultSession.on('will-download', (event, item) => {
    const baseDir = downloadDir || app.getPath('downloads');
    const target = path.join(baseDir, item.getFilename());
    item.setSavePath(target);
    const payload = () => ({
      name: item.getFilename(),
      path: target,
      total: item.getTotalBytes(),
      received: item.getReceivedBytes(),
      state: item.getState(),
    });
    send('download:update', { ...payload(), status: 'started' });
    item.on('updated', (_e, state) => send('download:update', { ...payload(), status: state }));
    item.on('done', (_e, state) => send('download:update', { ...payload(), status: state }));
  });
});

function send(channel, payload) {
  if (mainWindow && !mainWindow.isDestroyed()) mainWindow.webContents.send(channel, payload);
}

ipcMain.handle('app:info', () => ({
  version: app.getVersion(),
  electron: process.versions.electron,
  platform: process.platform,
}));

ipcMain.handle('fs:readText', async (_event, filePath) => fsp.readFile(filePath, 'utf8'));
ipcMain.handle('fs:readBase64', async (_event, filePath) => (await fsp.readFile(filePath)).toString('base64'));
ipcMain.handle('fs:writeText', async (_event, filePath, text) => {
  await fsp.mkdir(path.dirname(filePath), { recursive: true });
  await fsp.writeFile(filePath, text, 'utf8');
  return true;
});
ipcMain.handle('fs:writeBase64', async (_event, filePath, base64) => {
  await fsp.mkdir(path.dirname(filePath), { recursive: true });
  await fsp.writeFile(filePath, Buffer.from(String(base64).split(',').pop(), 'base64'));
  return true;
});

ipcMain.handle('fs:listTree', async (_event, root, depth = 4) => {
  const skip = new Set(['node_modules', '.git', 'dist', 'build', 'out']);
  async function walk(dir, level) {
    const entries = await fsp.readdir(dir, { withFileTypes: true }).catch(() => []);
    const items = [];
    for (const entry of entries) {
      if (entry.name.startsWith('.') && entry.name !== '.env') continue;
      if (skip.has(entry.name)) continue;
      const full = path.join(dir, entry.name);
      if (entry.isDirectory()) {
        items.push({ name: entry.name, path: full, dir: true, children: level > 1 ? await walk(full, level - 1) : [] });
      } else {
        const stat = await fsp.stat(full).catch(() => null);
        if (stat && stat.size < 4 * 1024 * 1024) items.push({ name: entry.name, path: full, dir: false, size: stat.size });
      }
    }
    return items.sort((a, b) => (a.dir === b.dir ? a.name.localeCompare(b.name) : a.dir ? -1 : 1));
  }
  return walk(root, depth);
});

const runningProcesses = new Map();

ipcMain.handle('proc:run', async (event, spec = {}) => {
  const id = spec.id || `proc${Date.now()}${Math.round(Math.random() * 1000)}`;
  const command = String(spec.command || '').trim();
  if (!command) return { ok: false, message: '缺少命令' };
  let tempScript = null;
  let shellCommand;
  if (process.platform === 'win32') {
    const comspec = process.env.ComSpec || 'cmd.exe';
    if (command.includes('"')) {
      tempScript = path.join(os.tmpdir(), `studio-cmd-${id}.cmd`);
      fs.writeFileSync(tempScript, `@echo off
${command}
`, 'utf8');
      shellCommand = { file: comspec, args: ['/d', '/c', tempScript] };
    } else {
      shellCommand = { file: comspec, args: ['/d', '/s', '/c', command] };
    }
  } else {
    shellCommand = { file: '/bin/sh', args: ['-lc', command] };
  }
  const child = spawn(shellCommand.file, shellCommand.args, {
    cwd: spec.cwd && fs.existsSync(spec.cwd) ? spec.cwd : process.cwd(),
    env: { ...process.env, ...(spec.env || {}) },
    windowsHide: true,
  });
  runningProcesses.set(id, child);
  const sender = event.sender;
  const send = (channel, payload) => { try { if (!sender.isDestroyed()) sender.send(channel, payload); } catch { /* 忽略 */ } };
  child.stdout.on('data', (chunk) => send('proc:out', { id, stream: 'stdout', text: chunk.toString() }));
  child.stderr.on('data', (chunk) => send('proc:out', { id, stream: 'stderr', text: chunk.toString() }));
  child.on('error', (error) => send('proc:out', { id, stream: 'stderr', text: String(error.message || error) }));
  child.on('close', (code) => {
    runningProcesses.delete(id);
    if (tempScript) { try { fs.unlinkSync(tempScript); } catch { /* 忽略 */ } }
    send('proc:exit', { id, code });
  });
  return { ok: true, id };
});

ipcMain.handle('debug:list', async (_event, spec = {}) => new Promise((resolve) => {
  const port = Number(spec.port) || 9230;
  const req = http.get({ hostname: '127.0.0.1', port, path: '/json/list', timeout: 4000 }, (res) => {
    let data = '';
    res.setEncoding('utf8');
    res.on('data', (chunk) => { data += chunk; });
    res.on('end', () => {
      try { resolve({ ok: true, list: JSON.parse(data) }); } catch { resolve({ ok: false, list: [] }); }
    });
  });
  req.on('error', (error) => resolve({ ok: false, list: [], error: String(error.message || error) }));
  req.on('timeout', () => { req.destroy(); resolve({ ok: false, list: [] }); });
}));

ipcMain.handle('esx:request', async (_event, spec = {}) => new Promise((resolve) => {
  let url;
  try { url = new URL(String(spec.url || '')); } catch { resolve({ ok: false, status: 0, body: '无效地址' }); return; }
  if (url.protocol !== 'https:') { resolve({ ok: false, status: 0, body: '仅支持 https' }); return; }
  const body = spec.body ? String(spec.body) : null;
  const headers = { ...(spec.headers || {}) };
  if (body) headers['content-length'] = Buffer.byteLength(body);
  const timer = setTimeout(() => { try { req.destroy(); } catch { /* 忽略 */ } resolve({ ok: false, status: 0, body: '超时' }); }, 20000);
  const req = https.request({
    hostname: url.hostname,
    port: url.port || 443,
    path: `${url.pathname}${url.search}`,
    method: spec.method || 'GET',
    headers,
    rejectUnauthorized: spec.insecure === false,
  }, (res) => {
    let data = '';
    res.setEncoding('utf8');
    res.on('data', (chunk) => {
      data += chunk;
      if (data.length > 8_000_000) { req.destroy(); clearTimeout(timer); resolve({ ok: false, status: 0, body: '响应过大' }); }
    });
    res.on('end', () => { clearTimeout(timer); resolve({ ok: true, status: res.statusCode, headers: res.headers, body: data }); });
  });
  req.on('error', (error) => { clearTimeout(timer); resolve({ ok: false, status: 0, body: String(error.message || error) }); });
  if (body) req.write(body);
  req.end();
}));

ipcMain.handle('proc:stop', async (_event, id) => {
  const child = runningProcesses.get(String(id));
  if (!child) return { ok: false };
  try { child.kill(); } catch { /* 忽略 */ }
  runningProcesses.delete(String(id));
  return { ok: true };
});

ipcMain.handle('shell:openExternal', async (_event, url) => {
  if (/^https?:\/\//i.test(url)) await shell.openExternal(url);
  return true;
});

app.whenReady().then(() => {
  Menu.setApplicationMenu(Menu.buildFromTemplate([
    { label: '文件', submenu: [{ role: 'quit', label: '退出' }] },
    { label: '视图', submenu: [{ role: 'reload', label: '重新载入' }, { role: 'toggleDevTools', label: '开发者工具' }, { type: 'separator' }, { role: 'resetZoom' }, { role: 'zoomIn' }, { role: 'zoomOut' }] },
  ]));
  createWindow();
  app.on('activate', () => { if (BrowserWindow.getAllWindows().length === 0) createWindow(); });
});

app.on('window-all-closed', () => { if (process.platform !== 'darwin') app.quit(); });
