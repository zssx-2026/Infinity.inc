/*
 * main.js - InfinityViewer, the Infinity.Inc browser window.
 *
 * One viewer, several applications. The window is the whole job: the program
 * already knows how to serve its own interface on loopback, so the shell
 * starts that server, waits for the port to answer, and points a window at
 * it. Nothing about the interface is duplicated here, which is what keeps
 * the window and the terminal showing the same program.
 *
 * The C++ program no longer draws a window. Every application serves its
 * interface over loopback HTTP from a `--serve-ui [--port=N]` mode - the
 * contract in cpp/core/include/inc/uiserver.hpp - and Electron is only the
 * frame around it. The sibling executable the window wraps is named by the
 * executable's own name, exactly as the command-line faces do it:
 *
 *   inc_gui.exe   inx_gui.exe   ->  Infinity Cloud             inc_cli.exe   7621
 *   ipm_gui.exe   ipmx_gui.exe  ->  InfinityPackageManager     ipm_cli.exe   7632
 *   int_gui.exe   intx_gui.exe  ->  Infinity Toolbox            int_cli.exe   7653
 *
 * The server executable is expected beside the shell, which is how the
 * installer lays the directory out. The window itself is always called
 * InfinityViewer: the product inside it is a tab, not the browser.
 */
const { app, BrowserWindow, Menu, ipcMain, shell, screen, protocol, session, webContents, dialog, clipboard } = require('electron');
const { DownloadManager } = require('./downloads');
const path = require('node:path');
const fs = require('node:fs');
const net = require('node:net');
const { spawn } = require('node:child_process');

/* Same rule as the other windows: no native error box, ever. Anything that
 * escapes lands in the log next to the settings, and the window stays up. */
function logCrash(what, detail) {
  try {
    const dir = app.getPath('userData');
    fs.mkdirSync(dir, { recursive: true });
    const text = (detail && (detail.stack || detail.message)) || String(detail || '');
    fs.appendFileSync(path.join(dir, 'crash.log'), new Date().toISOString() + ' ' + what + ' ' + text + '\n');
  } catch (ignored) { }
}
process.on('uncaughtException', (error) => logCrash('uncaughtException', error));
process.on('unhandledRejection', (error) => logCrash('unhandledRejection', error));

/* The chrome page is served from a scheme of its own, not from a loopback port.
 * A port is a fresh origin on every launch, so localStorage - the open tabs, the
 * theme, the playzone - would be thrown away each time the window started. A
 * registered scheme keeps one stable origin forever, and marking it standard and
 * secure lets it frame the application's http://127.0.0.1 page. */
const CHROME_SCHEME = 'infinity-shell';
const CHROME_ORIGIN = CHROME_SCHEME + '://ui/';
protocol.registerSchemesAsPrivileged([{
  scheme: CHROME_SCHEME,
  privileges: { standard: true, secure: true, supportFetchAPI: true, corsEnabled: true, stream: true }
}]);

const APPS = {
  inc: { name: 'Infinity Cloud', port: 7621 },
  ipm: { name: 'InfinityPackageManager', port: 7632 },
  int: { name: 'Infinity Toolbox', port: 7653 }
};

/* The eight window names, each mapped to the application it opens. The
 * administrator's copy has its own prefix, so the name on disk is not the
 * application name and must be translated before the port or the title is
 * looked up. */
const ADMIN_TO_BASE = {
  inc: 'inc', inx: 'inc',
  ipm: 'ipm', ipmx: 'ipm',
  int: 'int', intx: 'int'
};

/* The administrator's executable is the same program built with elevation in
 * mind, so the window that opens it is the same window. One shell directory is
 * shipped per product instead of one per face: --admin picks the twin, which
 * halves both the payload and the number of windows a shortcut could point at. */
const ADMIN_OF = { inc: 'inx', ipm: 'ipmx', int: 'intx' };

/* The shell's own file name decides the application, so one binary can be
 * renamed into any of the eight names without a rebuild. */
function prefixFromName() {
  const base = path.basename(process.execPath).replace(/\.exe$/i, '').toLowerCase();
  /* inc's administrator twin is inx, not incx (cpp/tools/build.mjs owns the
   * administrator prefixes), so every name is listed. The capture is the name
   * on disk, which for an administrator copy is not the application name: it
   * is translated through the table, or the window would take the wrong title
   * and the wrong port. */
  /* The installer ships this shell as <prefix>_window.exe (the name the
   * Start Menu shortcut has always used), while a development run keeps the
   * build output's <prefix>_gui.exe, so both spellings are accepted. */
  const named = /^(inc|inx|ipm|ipmx|int|intx)_(gui|window)$/.exec(base);
  if (named && ADMIN_TO_BASE[named[1]]) return ADMIN_TO_BASE[named[1]];
  for (const a of Object.keys(APPS)) if (base.indexOf(a) === 0) return a;
  return 'inc';
}

/* Where the command-line faces live. The installer puts them in the same
 * directory as the shell; a development run keeps them under a sibling
 * build folder, so a few plausible places are tried in order. */
function findServer(prefix) {
  const ext = process.platform === 'win32' ? '.exe' : '';
  const here = path.dirname(process.execPath);
  const candidates = [
    path.join(here, prefix + '_cli' + ext),
    path.join(here, 'payload', prefix + '_cli' + ext),
    path.join(here, '..', prefix + '_cli' + ext),
    path.join(process.resourcesPath || here, 'payload', prefix + '_cli' + ext)
  ];
  for (const c of candidates) { try { if (fs.existsSync(c)) return c; } catch (e) { } }
  return null;
}


/* 其它子产品。外壳只自带自己那一个 CLI（安装包一个产品一份），但用户装了
 * 整套时兄弟目录里还有别的产品。点应用卡片应该真的把那个产品跑起来，而不是
 * 打开一张写着「演示内容」的静态页——静态页在浏览器里没有任何意义。 */
const PRODUCTS = {
  inc: { name: 'Infinity Cloud', port: 7621, dir: 'Infinity Cloud' },
  ipm: { name: 'InfinityPackageManager', port: 7632, dir: 'InfinityPackageManager' },
  int: { name: 'Infinity Toolbox', port: 7653, dir: 'Infinity Toolbox' },
  ifm: { name: 'Infinity File Manager', port: 7623, dir: 'Infinity File Manager' }
};

const productProcs = {};
const productUrls = {};

/* 产品可能装在同目录（外壳自带的那一个）、兄弟产品目录（Studio 装出来的
 * 布局），或者开发树里的 cpp/out。按这个顺序找，找到第一个就用。 */
function productCliCandidates(prefix) {
  const ext = process.platform === 'win32' ? '.exe' : '';
  const here = path.dirname(process.execPath);
  const name = prefix + '_cli' + ext;
  const meta = PRODUCTS[prefix];
  const out = [
    path.join(here, name),
    path.join(here, '..', name)
  ];
  const local = process.env.LOCALAPPDATA;
  if (local) {
    const root = path.join(local, 'Programs', 'Infinity.Inc');
    if (meta) out.push(path.join(root, meta.dir, name));
    out.push(path.join(root, name));
  }
  /* 开发树：shell/build/<p>_gui-win32-x64/resources/app → 仓库根。 */
  out.push(path.join(here, '..', '..', '..', '..', 'cpp', 'out', prefix, name));
  out.push(path.join(here, '..', '..', '..', 'cpp', 'out', prefix, name));
  return out;
}

function findProductCli(prefix) {
  for (const c of productCliCandidates(prefix)) {
    try { if (fs.existsSync(c)) return c; } catch (e) { }
  }
  return null;
}

function productRunning(prefix) {
  return !!(productProcs[prefix] && productUrls[prefix]);
}

/* 起一个子产品并等它监听。返回 {url} 或 {error}，从不抛：调用方是页面的
 * 一次点击，失败要变成一张能读的卡片，而不是一个静默的空标签页。 */
async function ensureProduct(prefix) {
  if (!PRODUCTS[prefix]) return { error: 'unknown app: ' + prefix };
  if (productRunning(prefix)) return { url: productUrls[prefix], port: appPort };
  const exe = findProductCli(prefix);
  if (!exe) return { error: 'not installed' };
  const port = await pickPort(PRODUCTS[prefix].port);
  let proc;
  try {
    proc = spawn(exe, ['--serve-ui', '--port=' + port], {
      cwd: path.dirname(exe),
      stdio: 'ignore',
      windowsHide: true
    });
  } catch (e) {
    return { error: String((e && e.message) || e) };
  }
  productProcs[prefix] = proc;
  proc.on('exit', function () {
    delete productProcs[prefix];
    delete productUrls[prefix];
  });
  const up = await waitForPort(port, 20000, function () { return !!proc.exitCode === false; });
  if (!up) {
    try { proc.kill(); } catch (e) { }
    delete productProcs[prefix];
    return { error: 'server did not start' };
  }
  productUrls[prefix] = 'http://127.0.0.1:' + port + '/';
  return { url: productUrls[prefix], port: port };
}

/* A free loopback port at or after `base`. The preferred port is what the
 * installer's firewall rules and the user's muscle memory expect, so it is
 * tried first and only stepped over when something else already holds it -
 * a second copy of the suite, or a stale server that has not been reaped. */
function portFree(port) {
  return new Promise(function (resolve) {
    const s = net.createServer();
    s.once('error', function () { resolve(false); });
    s.once('listening', function () { s.close(function () { resolve(true); }); });
    s.listen(port, '127.0.0.1');
  });
}

async function pickPort(base) {
  for (let p = base; p < base + 64; p++) {
    if (await portFree(p)) return p;
  }
  return base;
}

/* Poll the port until the server answers. `alive` is consulted between
 * attempts so a server that has already exited fails fast instead of
 * burning the whole timeout. */
function waitForPort(port, timeoutMs, alive) {
  const deadline = Date.now() + timeoutMs;
  return new Promise(function (resolve) {
    const attempt = function () {
      if (alive && !alive()) { resolve(false); return; }
      const s = net.connect(port, '127.0.0.1');
      s.once('connect', function () { s.destroy(); resolve(true); });
      s.once('error', function () {
        s.destroy();
        if (Date.now() > deadline) resolve(false);
        else setTimeout(attempt, 250);
      });
    };
    attempt();
  });
}

let serverProc = null;
let win = null;
let appPort = 0;
let shellUrl = null;

function windowOptions(meta) {
  return {
    width: 1180,
    height: 780,
    minWidth: 900,
    minHeight: 600,
    title: 'InfinityViewer',
    backgroundColor: '#0e1116',
    autoHideMenuBar: true,
    /* A probe must not put a window on the user's screen: the renderer still
     * paints while hidden (paintWhenInitiallyHidden defaults to true), so the
     * capture and the DOM reads are unaffected. */
    show: !process.env.INFINITY_SHELL_PROBE,
    /* The chrome page draws its own title bar, tab strip and caption buttons
     * (shell.css keeps a drag region for them). A native frame on top of that
     * would show two title bars and two sets of window buttons. */
    frame: false,
    /* The chrome page reaches the window through preload.js and nothing else:
     * context isolation on, Node off, sandbox on. */
    webPreferences: {
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
      /* 外部网页装在 <webview> 里，chrome 页本身仍然只有 preload 这一条通路。 */
      webviewTag: true,
      preload: path.join(__dirname, 'preload.js')
    }
  };
}

/* The window talks to a local process that holds the user's GitHub token, so
 * it must never leave 127.0.0.1. `will-navigate` blocks a link or script that
 * tries to steer the window somewhere else, and the window-open handler keeps
 * a `target=_blank` link from opening a second, unguarded window. Both are
 * attached to every window, the served one and the error one alike. */
function guardWindow(w, ports) {
  const list = [CHROME_ORIGIN].concat([].concat(ports).filter(Boolean)
    .map(function (p) { return 'http://127.0.0.1:' + p + '/'; }));
  const local = function (target) {
    return list.some(function (prefix) { return target === prefix || target.indexOf(prefix) === 0; });
  };
  w.webContents.on('will-navigate', function (e, target) {
    if (!local(target)) e.preventDefault();
  });
  w.webContents.setWindowOpenHandler(function (d) {
    /* A real link is handed to the system browser; nothing remote is ever
     * loaded inside the shell. */
    if (/^https?:/i.test(d.url)) shell.openExternal(d.url);
    return { action: 'deny' };
  });
}

/* An error the user can read, drawn in the window itself. A blank white
 * page - or a window that never appears - is the worst possible failure:
 * it says nothing and looks like a hang. This says what went wrong and
 * what to do about it. */
function showFatal(meta, message) {
  const html =
    '<!doctype html><html lang="zh-CN"><head><meta charset="utf-8">' +
    '<title>InfinityViewer</title><style>' +
    'html,body{margin:0;height:100%}' +
    'body{background:#0e1116;color:#e6edf3;display:flex;align-items:center;' +
    'justify-content:center;font-family:"Microsoft YaHei",system-ui,-apple-system,sans-serif}' +
    '.box{max-width:640px;padding:40px 48px;text-align:center}' +
    'h1{font-size:20px;font-weight:600;margin:0 0 16px}' +
    'p{font-size:14px;line-height:1.7;color:#9da7b3;margin:0 0 10px;word-break:break-all}' +
    '.hint{color:#6b7684;font-size:13px;margin-top:20px}' +
    '</style></head><body><div class="box">' +
    '<h1>InfinityViewer 无法启动</h1><p>' + escapeHtml(meta.name) + '</p>' +
    '<p>' + escapeHtml(message) + '</p>' +
    '<p class="hint">请重新安装本程序，或确认安装目录中的命令行程序未被删除。</p>' +
    '</div></body></html>';

  Menu.setApplicationMenu(null);
  win = new BrowserWindow(windowOptions(meta));
  guardWindow(win, 0);
  win.loadURL('data:text/html;charset=utf-8,' + encodeURIComponent(html));
  win.on('closed', function () { win = null; shutdown(); });
}

function escapeHtml(s) {
  return String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;')
    .replace(/>/g, '&gt;').replace(/"/g, '&quot;');
}

/* ------------------------------------------------------------------ *
 * the chrome page (resources/app/ui)
 * ------------------------------------------------------------------ */

/* The chrome page, served from infinity-shell://ui/ out of resources/app/ui.
 * Nothing but static files leaves this handler, and every path is kept inside
 * the ui directory. A file:// document could not frame the application's
 * http://127.0.0.1 page; a registered scheme can. */
const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.woff2': 'font/woff2'
};

function serveChrome() {
  const root = path.join(__dirname, 'ui');
  protocol.handle(CHROME_SCHEME, function (req) {
    let rel = '/';
    try { rel = new URL(req.url).pathname || '/'; } catch (e) { rel = '/'; }
    const name = path.normalize(decodeURIComponent(rel === '/' ? '/index.html' : rel)).replace(/^[\\/]+/, '');
    const file = path.join(root, name);
    if (file !== root && file.indexOf(root + path.sep) !== 0) {
      return new Response('forbidden', { status: 403, headers: { 'content-type': 'text/plain; charset=utf-8' } });
    }
    try {
      const buf = fs.readFileSync(file);
      return new Response(buf, {
        status: 200,
        headers: {
          'content-type': MIME[path.extname(file).toLowerCase()] || 'application/octet-stream',
          'cache-control': 'no-store'
        }
      });
    } catch (e) {
      return new Response('not found', { status: 404, headers: { 'content-type': 'text/plain; charset=utf-8' } });
    }
  });
}

/* ------------------------------------------------------------------ *
 * downloads - the built-in download manager
 * ------------------------------------------------------------------ */

let downloads = null;

function downloadManager() {
  if (downloads) return downloads;
  const dir = path.join(app.getPath('downloads'), 'InfinityViewer');
  try { fs.mkdirSync(dir, { recursive: true }); } catch (e) { }
  downloads = new DownloadManager({
    dir: dir,
    stateFile: path.join(app.getPath('userData'), 'downloads.json'),
    /* Eight range requests per file is the IDM default and what makes a
     * single slow connection stop holding the whole transfer back. */
    connections: 8,
    concurrency: 3,
    onEvent: function (snap) { replyShell('host.download', snap); }
  });
  return downloads;
}

/* Chromium's own download path is turned off on purpose: everything the page
 * starts is handed to the engine above, which is what "built-in" means. */
function watchDownloads() {
  try {
    session.defaultSession.on('will-download', function (_e, item) {
      const url = item.getURL();
      if (!/^https?:/i.test(url)) return;
      item.cancel();
      try { downloadManager().start(url, item.getFilename()); } catch (err) { }
    });
  } catch (e) { }
}

function downloadCommand(p) {
  const mgr = downloadManager();
  const action = String(p.action || 'list');
  try {
    if (action === 'start') mgr.start(String(p.url || ''), p.name ? String(p.name) : undefined);
    else if (action === 'pause') mgr.pause(String(p.id));
    else if (action === 'resume') mgr.resume(String(p.id));
    else if (action === 'cancel') mgr.cancel(String(p.id));
    else if (action === 'remove') mgr.remove(String(p.id));
    else if (action === 'clear') mgr.clearDone();
    else if (action === 'open') {
      const it = mgr.find(String(p.id));
      if (it && it.file) shell.showItemInFolder(it.file);
    } else if (action === 'folder') shell.openPath(mgr.dir);
  } catch (e) {
    replyShell('host.download', { dir: mgr.dir, error: String(e.message || e), items: mgr.snapshot().items });
    return;
  }
  replyShell('host.download', mgr.snapshot());
}

/* Frames from the chrome page. The page owns its tabs and embeds the
 * application itself, so the host answers the window commands and keeps the
 * session - page content never crosses this bridge. */
function shellFrame(frame) {
  if (!frame || frame.channel !== 'infinity-shell') return;
  const p = frame.payload || {};
  switch (frame.type) {
    case 'shell.ready':
      replyShell('host.info', {
        host: 'electron',
        engine: 'Electron ' + process.versions.electron,
        runtime: 'iframe',
        protocol: 'infinity-shell/1',
        shell: '1.0.0',
        ua: 'Chrome/' + process.versions.chrome
      });
      break;
    case 'shell.window':
      windowCommand(p.action);
      break;
    case 'shell.session-save':
      try {
        fs.mkdirSync(path.dirname(sessionFile()), { recursive: true });
        fs.writeFileSync(sessionFile(), JSON.stringify(p, null, 2), 'utf8');
      } catch (e) { }
      replyShell('host.ack', { of: frame.type });
      break;
    case 'viewer.download':
      downloadCommand(p);
      break;
    case 'viewer.app': {
      const which = String(p.app || '');
      ensureProduct(which).then(function (r) {
        replyShell('host.app', { app: which, url: r.url || '', port: r.port || 0, error: r.error || '' });
      }).catch(function (e) {
        replyShell('host.app', { app: which, url: '', port: 0, error: String((e && e.message) || e) });
      });
      break;
    }
    case 'viewer.apps': {
      const known = {};
      for (const k of Object.keys(PRODUCTS)) {
        known[k] = { name: PRODUCTS[k].name, url: productUrls[k] || '', installed: !!findProductCli(k) };
      }
      replyShell('host.apps', { apps: known });
      break;
    }
    case 'viewer.open-external': {
      /* shell.open is already the page's "I opened a tab" notice, so asking the
       * host to hand a url to the system browser needs its own name. The toast
       * waits for this reply instead of claiming success up front. */
      const target = String(p.url || '');
      if (!/^https?:/i.test(target)) {
        replyShell('host.openExternal', { ok: false, url: target, error: 'only http(s) urls can be opened' });
        break;
      }
      shell.openExternal(target).then(function () {
        replyShell('host.openExternal', { ok: true, url: target, error: '' });
      }).catch(function (e) {
        replyShell('host.openExternal', { ok: false, url: target, error: String((e && e.message) || e) });
      });
      break;
    }
    case 'shell.openfile':
      /* Native picker, then the same shape shell.readfile answers with, so the
       * page has exactly one code path to parse. */
      openLocalDoc().then(function (doc) { replyShell('host.doc', doc); });
      break;
    case 'shell.readfile':
      replyShell('host.doc', readLocalDoc(String(p.path || '')));
      break;
    case 'shell.copy':
      /* The page's own clipboard API is focus-gated; the host can always write. */
      try {
        clipboard.writeText(String(p.text || ''));
        replyShell('host.copy', { ok: true });
      } catch (e) {
        replyShell('host.copy', { ok: false, error: String((e && e.message) || e) });
      }
      break;
    case 'shell.devtools': {
      replyShell('host.devtools', openDevtools(p.open !== false, String(p.tab || '')));
      break;
    }
    case 'shell.content-rect':
      /* The page renders the application in its own iframe, so no native
       * content region has to be positioned for it. */
      break;
    default:
      replyShell('host.ack', { of: frame.type });
      break;
  }
}

/* F12 has to inspect the page the user is actually looking at. When the active
 * tab is a webview that is the guest's own devtools; otherwise it is the chrome
 * page's. Electron can open both, so the host opens the real inspector instead
 * of drawing a fake log panel. */
function openDevtools(open, which) {
  if (!win || win.isDestroyed()) return { open: false, target: 'none' };
  let target = null;
  let kind = 'shell';
  try {
    const guests = webContents.getAllWebContents().filter(function (c) {
      return c.getType() === 'webview' && !c.isDestroyed();
    });
    if (guests.length && which !== 'protocol') { target = guests[0]; kind = 'webview'; }
  } catch (e) { }
  if (!target) target = win.webContents;
  try {
    if (open) target.openDevTools({ mode: 'detach' });
    else target.closeDevTools();
    return { open: !!open, target: kind };
  } catch (e) {
    return { open: false, target: kind, error: String((e && e.message) || e) };
  }
}

function replyShell(type, payload) {
  if (!win || win.isDestroyed()) return;
  try {
    win.webContents.send('shell:host-frame', {
      channel: 'infinity-shell', v: 1, dir: 'to-shell', type: type,
      payload: payload || {}, ts: Date.now(), id: 'host-' + Date.now()
    });
  } catch (e) { }
}

/* The window buttons the chrome draws, done to the real window. */
function windowCommand(action) {
  if (!win || win.isDestroyed()) return;
  if (action === 'minimize') win.minimize();
  else if (action === 'maximize') { if (win.isMaximized()) win.unmaximize(); else win.maximize(); }
  else if (action === 'restore') { if (win.isMinimized()) win.restore(); else win.unmaximize(); }
  else if (action === 'close') win.close();
  else if (action === 'new' && shellUrl) {
    const other = new BrowserWindow(windowOptions({ name: win.getTitle() }));
    guardWindow(other, appPort);
    other.loadURL(shellUrl);
  }
}

function sessionFile() {
  return path.join(app.getPath('userData'), 'shell-session.json');
}

/* ------------------------------------------------------------------ *
 * local documents (the reader tab)
 *
 * The page is sandboxed and cannot open a file, so both the picker and the
 * read happen here and the bytes travel back inside a host.doc frame. Three
 * refusals are deliberate: binary files, anything over 2 MB, and paths that
 * are not regular files. Saying why beats an empty tab.
 * ------------------------------------------------------------------ */
const DOC_MAX_BYTES = 2 * 1024 * 1024;
const DOC_TEXT_EXT = {
  md: 1, markdown: 1, mdx: 1, txt: 1, text: 1, log: 1, csv: 1, tsv: 1, json: 1, jsonc: 1,
  js: 1, mjs: 1, cjs: 1, ts: 1, tsx: 1, jsx: 1, css: 1, scss: 1, less: 1, html: 1, htm: 1,
  xml: 1, svg: 1, yml: 1, yaml: 1, toml: 1, ini: 1, cfg: 1, conf: 1, env: 1, ps1: 1,
  bat: 1, cmd: 1, sh: 1, bash: 1, py: 1, rb: 1, go: 1, rs: 1, java: 1, kt: 1, c: 1,
  h: 1, cc: 1, cpp: 1, hpp: 1, cs: 1, php: 1, sql: 1, diff: 1, patch: 1, nsi: 1, cmake: 1
};

function readLocalDoc(file) {
  const out = { path: String(file || ''), name: path.basename(String(file || '')), text: '', size: 0, mtime: 0, error: '', truncated: false };
  try {
    const st = fs.statSync(out.path);
    if (!st.isFile()) { out.error = 'not-a-file'; return out; }
    out.size = st.size;
    out.mtime = Math.round(st.mtimeMs);
    if (st.size > DOC_MAX_BYTES) { out.error = 'too-large'; return out; }
    const buf = fs.readFileSync(out.path);
    /* A NUL byte in the first 8 KB is the cheap, reliable binary tell. */
    if (buf.subarray(0, 8192).indexOf(0) >= 0) { out.error = 'binary'; return out; }
    out.text = buf.toString('utf8');
  } catch (e) {
    out.error = String((e && e.code) || (e && e.message) || e);
  }
  return out;
}

function openLocalDoc() {
  const filters = [
    { name: 'Text and code', extensions: Object.keys(DOC_TEXT_EXT) },
    { name: 'Markdown', extensions: ['md', 'markdown', 'mdx'] },
    { name: 'All files', extensions: ['*'] }
  ];
  return dialog.showOpenDialog(win, { title: '打开本机文件', properties: ['openFile'], filters: filters })
    .then(function (r) {
      if (!r || r.canceled || !r.filePaths || !r.filePaths.length) { return { canceled: true }; }
      return readLocalDoc(r.filePaths[0]);
    })
    .catch(function (e) { return { canceled: false, path: '', error: String((e && e.message) || e) }; });
}

/* Drive the chrome's window buttons through the real bridge and record what
 * the window did after each one. Only the probe calls this. */
function probeWindowActions(done) {
  const steps = [];
  const fire = function (action) {
    const js = 'window.__INFINITY_HOST__.postMessage({channel:"infinity-shell",v:1,' +
      'dir:"to-host",type:"shell.window",payload:{action:"' + action + '"}}); true';
    return win.webContents.executeJavaScript(js).catch(function () { return null; });
  };
  const seq = [
    ['minimize', function () { return { minimized: win.isMinimized() }; }],
    ['restore', function () { return { minimized: win.isMinimized() }; }],
    ['maximize', function () { return { maximized: win.isMaximized() }; }],
    ['restore', function () { return { maximized: win.isMaximized() }; }],
    /* A new window must be a second window on the same chrome origin. */
    ['new', function () { return { windows: BrowserWindow.getAllWindows().length }; }]
  ];
  let i = 0;
  const next = function () {
    if (i >= seq.length) { done(steps); return; }
    const step = seq[i++];
    fire(step[0]).then(function () {
      setTimeout(function () {
        const rec = { action: step[0] };
        const state = step[1]();
        Object.keys(state).forEach(function (k) { rec[k] = state[k]; });
        steps.push(rec);
        next();
      }, 600);
    });
  };
  next();
}

/* INFINITY_SHELL_PROBE_WEB proves the browsing half of the shell: an http URL
 * opened in the chrome becomes a real <webview> guest (own renderer, own
 * network stack), not the iframe card the demo host draws. The page is served
 * from a loopback server so the check needs no network. */
function probeWebPage(done) {
  const http = require('node:http');
  const page = '<!doctype html><meta charset="utf-8"><title>Probe Web Page</title>' +
    '<style>body{font:16px sans-serif;background:#102030;color:#eee;padding:24px}</style>' +
    '<h1>probe web page</h1><p>rendered inside a webview guest</p>';
  const srv = http.createServer(function (req, res) {
    res.writeHead(200, { 'content-type': 'text/html; charset=utf-8', 'cache-control': 'no-store' });
    res.end(page);
  });
  const fail = function (e) {
    try { srv.close(); } catch (err) { }
    done({ error: String((e && e.message) || e) });
  };
  srv.on('error', fail);
  srv.listen(0, '127.0.0.1', function () {
    const url = 'http://127.0.0.1:' + srv.address().port + '/probe.html';
    win.webContents.executeJavaScript(
      'window.__InfinityShell.open(' + JSON.stringify(url) + ',"current"); true'
    ).then(function () {
      setTimeout(function () {
        win.webContents.executeJavaScript(
          '(function(){var w=document.querySelector("webview");var st=window.__InfinityShell.state;' +
          'var t=st.tabs.filter(function(x){return x.id===st.activeTab;})[0]||{};' +
          'return {webviews:document.querySelectorAll("webview").length,' +
          'url:(w&&w.getURL)?w.getURL():"",title:(w&&w.getTitle)?w.getTitle():"",' +
          'kind:t.kind||"",tabUrl:t.url||"",body:((w&&w.executeJavaScript)?"guest":"none")};})()'
        ).then(function (state) {
          /* 地址栏里不是网址的输入必须变成真搜索，而不是一张"演示模式"卡片。 */
          win.webContents.executeJavaScript(
            'window.__InfinityShell.open("probe search query","current");' +
            '(function(){var st=window.__InfinityShell.state;' +
            'var t=st.tabs.filter(function(x){return x.id===st.activeTab;})[0]||{};' +
            'return {url:t.url||"",kind:t.kind||"",query:t.query||""};})()'
          ).then(function (search) {
            state.search = search;
            try { srv.close(); } catch (err) { }
            done(state);
          }).catch(function (e) {
            state.search = { error: String((e && e.message) || e) };
            try { srv.close(); } catch (err) { }
            done(state);
          });
        }).catch(fail);
      }, 2500);
    }).catch(fail);
  });
}

/* INFINITY_SHELL_PROBE_GUEST_DL answers the question a "built-in download
 * manager" has to answer: does a download started inside a real web page reach
 * our panel, or only the one typed into it by hand? The page is served from
 * loopback with Content-Disposition: attachment, the guest clicks its own link,
 * and the panel is read afterwards. */
function probeGuestDownload(done) {
  const http = require('node:http');
  const body = Buffer.alloc(2 * 1024 * 1024, 7);
  const page = '<!doctype html><meta charset="utf-8"><title>Guest Download</title>' +
    '<a id="dl" href="/file.bin">download the file</a>';
  const srv = http.createServer(function (req, res) {
    if (req.url.indexOf('/file.bin') === 0) {
      res.writeHead(200, {
        'content-type': 'application/octet-stream',
        'content-length': String(body.length),
        'content-disposition': 'attachment; filename="guest.bin"'
      });
      res.end(body);
      return;
    }
    res.writeHead(200, { 'content-type': 'text/html; charset=utf-8', 'cache-control': 'no-store' });
    res.end(page);
  });
  const fail = function (e) {
    try { srv.close(); } catch (err) { }
    done({ error: String((e && e.message) || e) });
  };
  srv.on('error', fail);
  srv.listen(0, '127.0.0.1', function () {
    const url = 'http://127.0.0.1:' + srv.address().port + '/page.html';
    /* 上一轮探针留下的队列项会让「刚点的这一下进了面板吗」这个断言失去意义，
     * 所以先把队列清空再点。 */
    win.webContents.executeJavaScript(
      '(function(){var st=window.__InfinityShell.downloads.state;' +
      '(st.items||[]).slice().forEach(function(i){window.__InfinityShell.downloads.command("remove",{id:i.id});});' +
      'return (st.items||[]).length;})()'
    ).then(function () {
      win.webContents.executeJavaScript(
        'window.__InfinityShell.open(' + JSON.stringify(url) + ',"current"); true'
      ).then(function () {
      setTimeout(function () {
        win.webContents.executeJavaScript(
          '(function(){var w=document.querySelector("webview");' +
          'if(!w||!w.executeJavaScript) return "no guest";' +
          'w.executeJavaScript("document.getElementById(\'dl\').click(); true");' +
          'return "clicked " + (w.getURL?w.getURL():"");})()'
        ).then(function (clicked) {
          setTimeout(function () {
            win.webContents.executeJavaScript(
              '(function(){var st=window.__InfinityShell.downloads.state;' +
              'var p=document.getElementById("dlpanel");' +
              'return {items:(st.items||[]).length,' +
              'names:(st.items||[]).map(function(i){return i.name;}),' +
              'bytes:(st.items||[]).map(function(i){return i.received;}),' +
              'text:p?String(p.textContent||"").slice(0,200):""};})()'
            ).then(function (state) {
              state.clicked = clicked;
              /* 面板说有，磁盘上也得真有，否则「下载完成」只是一行字。 */
              try {
                const fsx = require('node:fs');
                const target = path.join(app.getPath('downloads'), 'InfinityViewer', 'guest.bin');
                state.file = target;
                state.onDisk = fsx.existsSync(target) ? fsx.statSync(target).size : -1;
              } catch (err) { state.onDisk = -2; }
              try { srv.close(); } catch (err) { }
              done(state);
            }).catch(fail);
          }, 4000);
        }).catch(fail);
      }, 2500);
    }).catch(fail);
    }).catch(fail);
  });
}

/* INFINITY_SHELL_PROBE_APPS proves an app card opens the real product: the page
 * asks the host for the product, the host starts that product's own UI service,
 * and the tab ends up on http://127.0.0.1:<port>/ with a guest actually loading
 * it. A static sample page would pass none of these. */
function probeHttpGet(url, cb) {
  const done = function (r) { try { cb(r); } catch (e) { } };
  if (!url) { done({ code: 0, bytes: 0, error: 'no url' }); return; }
  const httpMod = require('node:http');
  let req;
  try {
    req = httpMod.get(url, { timeout: 15000 }, function (res) {
      let n = 0;
      res.on('data', function (c) { n += c.length; });
      res.on('end', function () { done({ code: res.statusCode || 0, bytes: n }); });
      res.on('error', function (e) { done({ code: -1, bytes: n, error: String((e && e.message) || e) }); });
    });
  } catch (e) { done({ code: -1, bytes: 0, error: String((e && e.message) || e) }); return; }
  req.on('timeout', function () { try { req.destroy(); } catch (e) { } done({ code: -1, bytes: 0, error: 'timeout' }); });
  req.on('error', function (e) { done({ code: -1, bytes: 0, error: String((e && e.message) || e) }); });
}

/* INFINITY_SHELL_PROBE_LIB answers a promise the shell makes on screen: a star
 * you click and a collection you save are still there next time you open the
 * window. One launch writes them, a second launch on the same profile reads them
 * back - an in-memory toggle passes the first launch and fails the second. */
/* INFINITY_SHELL_PROBE_SETTINGS proves the settings dialog is not a form that
 * forgets: one launch changes language, theme, sidebar, home and exit-ask and
 * saves them; a second launch on the same profile must come up already in that
 * language and theme, with the sidebar in the chosen state. Reading the store
 * alone would pass for a build that never applies it. */
/* INFINITY_SHELL_PROBE_SEARCH drives the sidebar search box: three real tabs,
 * a title match, a URL-only match and a miss that must show the empty state.
 * The box had a listener and no evidence, so "it filters" was an assumption. */
/* INFINITY_SHELL_PROBE_KEYS drives the keyboard: every advertised shortcut is
 * dispatched as a real KeyboardEvent and the effect is read back from state.
 * A shortcut that only exists in the menu's hint text would leave
 * defaultPrevented false and the state untouched. */
/* INFINITY_SHELL_PROBE_PARTS proves the chrome really loads in pieces. The
 * single 122 KB script was parsed and executed before the first click, so every
 * feature cost every launch. The parts must now arrive on demand: the four that
 * are one click away are prefetched after first paint, the anim demo is not
 * fetched at all until it is asked for, and each one must register itself
 * exactly once. Reading the source would pass for a loader that never runs. */
function probeParts(done) {
  const out = { steps: [] };
  const fail = function (e) {
    out.error = String((e && e.message) || e);
    done(out);
  };
  const run = function (js) { return win.webContents.executeJavaScript(js); };
  const sleep = function (ms) { return new Promise(function (r) { setTimeout(r, ms); }); };
  const consoleErrors = [];
  win.webContents.on('console-message', function (e, level, message) {
    if (level >= 2) { consoleErrors.push(String(message).slice(0, 300)); }
  });
  const snap = '(function(){var s=window.__InfinityShell||{};var p=s.parts||{};' +
    'var tags=document.querySelectorAll(\'script[src*="assets/js/parts/"]\');var srcs=[];' +
    'for(var i=0;i<tags.length;i++){srcs.push(String(tags[i].getAttribute("src")||"").split("/").pop());}' +
    'return {loaded:Object.keys(p.loaded||{}).sort(),pending:(p.pending?p.pending():[]).sort(),' +
    'scripts:srcs.sort(),partError:document.documentElement.getAttribute("data-part-error"),' +
    'waiting:document.querySelectorAll(".internal-wait").length,' +
    'internal:document.querySelectorAll(".internal").length,' +
    'dlOpen:!!(document.getElementById("dlpanel")&&!document.getElementById("dlpanel").hidden),' +
    'menuOpen:!!(document.getElementById("menu")&&!document.getElementById("menu").hidden),' +
    'pzOpen:!!(document.getElementById("playzone")&&!document.getElementById("playzone").hidden),' +
    'core:!!window.__InfinityShellCore,errs:(window.__probeErrs||[]).slice(0,4)};})()';
  run(snap)
    .then(function (r) { out.steps.push({ step: 'boot', v: r }); return run('window.__probeErrs=[];window.addEventListener("error",function(e){window.__probeErrs.push(String((e.error&&e.error.stack)||e.message));});true'); })
    .then(function () { return run('window.__InfinityShell.open("about:history","current"); true'); })
    .then(function () { return sleep(1200); })
    .then(function () { return run(snap); })
    .then(function (r) { out.steps.push({ step: 'history', v: r }); return run('(function(){var b=document.getElementById("btn-downloads");if(!b){return {err:"no button"};}try{b.click();}catch(e){return {err:String((e&&e.stack)||e)};}var p=document.getElementById("dlpanel");return {ok:true,hidden:p?p.hidden:null};})()'); })
    .then(function (r) { out.steps.push({ step: 'dlclick', v: r }); return sleep(50); })
    .then(function () { return sleep(600); })
    .then(function () { return run(snap); })
    .then(function (r) { out.steps.push({ step: 'downloads', v: r }); return run('(function(){var b=document.getElementById("btn-menu");if(!b){return {err:"no button"};}try{b.click();}catch(e){return {err:String((e&&e.stack)||e)};}var m=document.getElementById("menu");return {ok:true,hidden:m?m.hidden:null};})()'); })
    .then(function (r) { out.steps.push({ step: 'menuclick', v: r }); return sleep(50); })
    .then(function () { return sleep(600); })
    .then(function () { return run(snap); })
    .then(function (r) { out.steps.push({ step: 'menu', v: r }); return run('(function(){var b=document.getElementById("btn-playzone");if(!b){return {err:"no button"};}try{b.click();}catch(e){return {err:String((e&&e.stack)||e)};}var z=document.getElementById("playzone");return {ok:true,hidden:z?z.hidden:null};})()'); })
    .then(function (r) { out.steps.push({ step: 'pzclick', v: r }); return sleep(50); })
    .then(function () { return sleep(800); })
    .then(function () { return run(snap); })
    .then(function (r) { out.steps.push({ step: 'playzone', v: r }); out.errors = consoleErrors; done(out); })
    .catch(fail);
}

function probeShortcuts(done) {
  const http = require('node:http');
  const titles = { '/alpha.html': 'Alpha Report', '/beta.html': 'Beta Notes' };
  const srv = http.createServer(function (req, res) {
    const name = titles[req.url.split('?')[0]] || 'Untitled';
    res.writeHead(200, { 'content-type': 'text/html; charset=utf-8', 'cache-control': 'no-store' });
    res.end('<!doctype html><meta charset="utf-8"><title>' + name + '</title><h1>' + name + '</h1>');
  });
  const out = { steps: [] };
  const run = function (js) { return win.webContents.executeJavaScript(js); };
  const sleep = function (ms) { return new Promise(function (r) { setTimeout(r, ms); }); };
  const fail = function (e) {
    try { srv.close(); } catch (err) { }
    out.error = String((e && e.message) || e);
    done(out);
  };
  const snap = '(function(){var s=window.__InfinityShell.state;' +
    'var t=s.tabs.filter(function(x){return x.id===s.activeTab;})[0]||{};' +
    'return {tabs:s.tabs.length,activeId:s.activeTab,url:t.url||"",firstId:(s.tabs[0]||{}).id||""};})()';
  const press = function (k, mods) {
    const o = { key: k, bubbles: true, cancelable: true };
    if (mods && mods.ctrl) { o.ctrlKey = true; }
    if (mods && mods.shift) { o.shiftKey = true; }
    if (mods && mods.alt) { o.altKey = true; }
    return run('(function(){var e=new KeyboardEvent("keydown",' + JSON.stringify(o) + ');' +
      'document.dispatchEvent(e);return {prevented:!!e.defaultPrevented};})()');
  };
  const record = function (name, js, extra) {
    return run(js).then(function (r) {
      const rec = { step: name };
      if (extra) { Object.keys(extra).forEach(function (k) { rec[k] = extra[k]; }); }
      if (r && typeof r === 'object') { Object.keys(r).forEach(function (k) { rec[k] = r[k]; }); }
      else { rec.value = r; }
      out.steps.push(rec);
      return rec;
    });
  };
  srv.on('error', fail);
  srv.listen(0, '127.0.0.1', async function () {
    try {
      const base = 'http://127.0.0.1:' + srv.address().port;
      out.base = base;
      const alpha = base + '/alpha.html';
      const beta = base + '/beta.html';
      await run('window.__InfinityShell.history.clear(); window.__InfinityShell.open(' + JSON.stringify(alpha) + ',"current"); true');
      await sleep(1600);
      let r = await press('t', { ctrl: true });
      await sleep(400);
      await record('ctrl-t', snap, { prevented: r.prevented });
      r = await press('w', { ctrl: true });
      await sleep(400);
      await record('ctrl-w', snap, { prevented: r.prevented });
      r = await press('l', { ctrl: true });
      await record('ctrl-l', 'document.activeElement?document.activeElement.id:""', { prevented: r.prevented });
      r = await press('d', { ctrl: true });
      const fav1 = await record('ctrl-d-on', '(function(){var s=window.__InfinityShell;var u=document.querySelector("#address").value||"";return {fav:s.favorites.has(u)};})()', { prevented: r.prevented });
      r = await press('d', { ctrl: true });
      await record('ctrl-d-off', '(function(){var s=window.__InfinityShell;var u=document.querySelector("#address").value||"";return {fav:s.favorites.has(u),url:u};})()', { prevented: r.prevented });
      out.favoriteFirst = fav1;
      await run('window.__InfinityShell.open(' + JSON.stringify(beta) + ',"current"); true');
      await sleep(1600);
      r = await press('ArrowLeft', { alt: true });
      await sleep(1500);
      await record('alt-left', snap, { prevented: r.prevented });
      r = await press('ArrowRight', { alt: true });
      await sleep(1500);
      await record('alt-right', snap, { prevented: r.prevented });
      await run('window.__InfinityShell.open("about:home","newTab"); true');
      await sleep(900);
      const prevTab = await run(snap);
      r = await press('Tab', { ctrl: true });
      await sleep(400);
      await record('ctrl-tab', snap, { prevented: r.prevented, prevId: prevTab.activeId });
      r = await press('1', { ctrl: true });
      await sleep(400);
      await record('ctrl-1', snap, { prevented: r.prevented });
      r = await press('h', { ctrl: true });
      await sleep(900);
      await record('ctrl-h', snap, { prevented: r.prevented });
      r = await press('j', { ctrl: true });
      await sleep(600);
      await record('ctrl-j-open', '!document.getElementById("dlpanel").hidden', { prevented: r.prevented });
      r = await press('j', { ctrl: true });
      await sleep(600);
      await record('ctrl-j-close', '!document.getElementById("dlpanel").hidden', { prevented: r.prevented });
      r = await press('E', { ctrl: true, shift: true });
      await record('ctrl-shift-e', 'document.getElementById("body").classList.contains("sb-collapsed")', { prevented: r.prevented });
      r = await press('G', { ctrl: true, shift: true });
      await sleep(500);
      await record('ctrl-shift-g', '!document.getElementById("playzone").hidden', { prevented: r.prevented });
      await press('G', { ctrl: true, shift: true });
      await sleep(400);
      r = await press('O', { ctrl: true, shift: true });
      await sleep(900);
      await record('ctrl-shift-o', snap, { prevented: r.prevented });
      r = await press('Y', { ctrl: true, shift: true });
      await sleep(900);
      await record('ctrl-shift-y', snap, { prevented: r.prevented });
      r = await press('P', { ctrl: true, shift: true });
      await sleep(600);
      await record('ctrl-shift-p', '!document.getElementById("devtools").hidden', { prevented: r.prevented });
      r = await press('F6');
      await record('f6', 'document.activeElement?document.activeElement.id:""', { prevented: r.prevented });
      r = await press('Escape');
      await sleep(400);
      await record('escape', '!document.getElementById("devtools").hidden', { prevented: r.prevented });
      try { srv.close(); } catch (e) { }
      done(out);
    } catch (e) { fail(e); }
  });
}

/* INFINITY_SHELL_PROBE_READER proves a document opened from disk really
 * renders. The page asks the host (shell.readfile), the host reads the bytes,
 * the reader part formats them with the vendored marked / highlight.js builds.
 * Two claims here cannot be faked by a screenshot: the Markdown sanitizer must
 * drop <script> and onerror=, and the code path must produce highlight spans
 * plus a gutter whose line count equals the file's. The native picker is not
 * clicked - a real dialog needs a user - but the frame it answers with is the
 * exact one exercised here. */
function probeReader(done) {
  const out = { steps: [] };
  const tmp = path.join(app.getPath('temp'), 'infinity-reader-probe');
  const files = {
    md: path.join(tmp, 'note.md'),
    js: path.join(tmp, 'app.js'),
    bin: path.join(tmp, 'blob.bin'),
    huge: path.join(tmp, 'huge.txt'),
    gone: path.join(tmp, 'gone.txt')
  };
  const finish = function (e) {
    if (e) { out.error = String((e && e.message) || e); }
    try { fs.rmSync(tmp, { recursive: true, force: true }); } catch (err) { }
    done(out);
  };
  try {
    fs.rmSync(tmp, { recursive: true, force: true });
    fs.mkdirSync(tmp, { recursive: true });
    fs.writeFileSync(files.md, [
      '# 阅读器探针',
      '',
      '这一行是正文，用来证明 Markdown 真的被排版，而不是原样吐出来。',
      '',
      '| 列一 | 列二 |',
      '| --- | --- |',
      '| 甲 | 乙 |',
      '',
      '```js',
      'var probe = 1;',
      '```',
      '',
      '- 列表项一',
      '- 列表项二',
      '',
      '[外部链接](https://example.com/doc)',
      '',
      '<script>window.__docPwned = 1;</script>',
      '<img src="x.png" onerror="window.__docPwned = 2;">'
    ].join('\n'), 'utf8');
    fs.writeFileSync(files.js, [
      '"use strict";',
      '',
      'function probeReaderProbe(a, b) {',
      '  var total = a + b;',
      '  return total; // 行数必须和行号对上',
      '}',
      '',
      'module.exports = probeReaderProbe;'
    ].join('\n'), 'utf8');
    fs.writeFileSync(files.bin, Buffer.from([0x50, 0x4b, 0x03, 0x04, 0x00, 0x00, 0x01, 0x02]));
    fs.writeFileSync(files.huge, 'x'.repeat(2 * 1024 * 1024 + 64), 'utf8');
  } catch (e) { finish(e); return; }

  /* A rejected executeJavaScript means the page threw or the context went
   * away; keeping the message beats "Script failed to execute" with no clue. */
  const jsErrors = [];
  const run = function (js) {
    return win.webContents.executeJavaScript(js).catch(function (e) {
      jsErrors.push(String((e && e.message) || e).slice(0, 300));
      return null;
    });
  };
  const sleep = function (ms) { return new Promise(function (r) { setTimeout(r, ms); }); };

  /* Every read is scoped to the active reader tab's own view: hidden tabs keep
   * their DOM, so a document-wide querySelector could answer with the wrong
   * document and look correct. */
  const snapJs = '(function(){try{var s=window.__InfinityShell||{};var core=window.__InfinityShellCore||{};' +
    'var tabs=(s.reader&&s.reader.tabs)?s.reader.tabs():[];var tb=tabs.length?tabs[tabs.length-1]:null;' +
    'var v=tb&&tb.view?tb.view:null;var doc=v?v.querySelector(".doc"):null;' +
    'function q(sel){return doc?doc.querySelector(sel):null;}' +
    'var code=q(".doc-code");var gut=q(".doc-gutter");var pre=q(".doc-pre");' +
    'var toastEl=document.getElementById("toast");' +
    'return {tabs:tabs.length,kind:tb?String(tb.kind||""):"",mode:tb?String(tb.docMode||""):"",' +
    'name:q(".doc-name")?String(q(".doc-name").textContent||""):"",' +
    'meta:q(".doc-meta")?String(q(".doc-meta").textContent||""):"",' +
    'h1:q(".doc-md h1")?String(q(".doc-md h1").textContent||""):"",' +
    'md:!!q(".doc-md"),pre:!!pre,wrap:!!(doc&&doc.querySelector(".doc-body.doc-wrap")),' +
    'gutter:gut?String(gut.textContent||"").split("\\n").length:0,' +
    'hljs:code?code.querySelectorAll("span[class*=hljs-]").length:0,' +
    'lang:pre?String(pre.getAttribute("data-lang")||""):"",' +
    'scripts:doc?doc.querySelectorAll("script").length:-1,' +
    'onerror:doc?doc.querySelectorAll("[onerror]").length:-1,' +
    'imgMissing:doc?doc.querySelectorAll("img[data-doc-missing]").length:-1,' +
    'pwned:typeof window.__docPwned,err:q(".doc-error-d")?String(q(".doc-error-d").textContent||""):"",' +
    'toast:String((toastEl&&toastEl.textContent)||""),' +
    'part:!!(core.parts&&core.parts.reader),' +
    'readerScripts:document.querySelectorAll(\'script[src*="parts/reader"]\').length,' +
    'log:(s.log?s.log():[]).slice(-8).map(function(e){return e.dir+":"+e.type;})};' +
    '}catch(e){return {snapError:String((e && e.stack) || e)};}})()';

  const actJs = function (name) {
    return '(function(){var s=window.__InfinityShell||{};var tabs=(s.reader&&s.reader.tabs)?s.reader.tabs():[];' +
      'var tb=tabs.length?tabs[tabs.length-1]:null;var v=tb&&tb.view?tb.view:null;if(!v){return false;}' +
      'var b=v.querySelector(\'[data-doc-act="' + name + '"]\');if(!b){return false;}b.click();return true;})()';
  };
  /* Guarded: a throw inside the page must come back as a readable string,
   * because Electron only reports "Script failed to execute". */
  const requestJs = function (file) {
    return '(function(){try{window.__InfinityShell.reader.request(' + JSON.stringify(file) + ');return "ok";}' +
      'catch(e){return "ERR: " + String((e && e.stack) || e);}})()';
  };

  const readStep = async function (label, file, wait) {
    const req = await run(requestJs(file));
    await sleep(wait || 1500);
    const st = await run(snapJs);
    out.steps.push(Object.assign({ step: label, file: path.basename(file), req: req }, st));
    return st;
  };

  /* The page boots before this probe is attached, so a throw inside boot()
   * would only survive as a console line. Reload once with the listener in
   * place and keep every error/warning the renderer prints. */
  const consoleErrors = [];
  win.webContents.on('console-message', function (e, level, message) {
    if (level >= 2) { consoleErrors.push(String(message).slice(0, 400)); }
  });

  (async function () {
    await new Promise(function (res) {
      win.webContents.once('did-finish-load', function () { res(); });
      win.webContents.reload();
    });
    await sleep(1500);
    out.boot = await run('(function(){var c=window.__InfinityShellCore||{};' +
      'return {part:!!(c.parts&&c.parts.reader),' +
      'scripts:document.querySelectorAll(\'script[src*="parts/reader"]\').length};})()');

    const md = await readStep('markdown', files.md, 1800);
    out.mdText = md.h1;

    await run(actJs('mode'));
    await sleep(900);
    out.steps.push(Object.assign({ step: 'markdown-source' }, await run(snapJs)));

    await run(actJs('wrap'));
    await sleep(300);
    out.steps.push(Object.assign({ step: 'wrap' }, await run(snapJs)));
    await run(actJs('wrap'));
    await sleep(200);

    const code = await readStep('code', files.js, 1800);
    out.codeLines = code.gutter;

    await run(actJs('copy'));
    await sleep(400);
    out.steps.push(Object.assign({ step: 'copy' }, await run(snapJs)));

    /* Rewrite the file, then press the tab's own reload button: the new bytes
     * must come back through the host, not from the copy the tab already has. */
    fs.writeFileSync(files.js, fs.readFileSync(files.js, 'utf8') + '\n// reloaded marker\n', 'utf8');
    await run(actJs('reload'));
    await sleep(1200);
    out.steps.push(Object.assign({ step: 'reload' }, await run(snapJs)));

    await readStep('binary', files.bin, 900);
    await readStep('too-large', files.huge, 900);
    await readStep('missing', files.gone, 900);

    await run('(function(){var s=window.__InfinityShell;var t=s.reader.tabs().slice();' +
      'for(var i=0;i<t.length;i++){s.close(t[i].id);}return true;})()');
    await sleep(600);
    out.steps.push(Object.assign({ step: 'closed' }, await run(snapJs)));
    out.jsErrors = jsErrors;
    out.console = consoleErrors;
    finish(null);
  })().catch(function (e) { out.jsErrors = jsErrors; finish(e); });
}

function probeSearch(done) {
  const http = require('node:http');
  const pages = {
    '/alpha.html': 'Alpha Report',
    '/beta.html': 'Beta Notes',
    '/needle-url.html': 'Third Page'
  };
  const srv = http.createServer(function (req, res) {
    const name = pages[req.url.split('?')[0]] || 'Untitled';
    res.writeHead(200, { 'content-type': 'text/html; charset=utf-8', 'cache-control': 'no-store' });
    res.end('<!doctype html><meta charset="utf-8"><title>' + name + '</title><h1>' + name + '</h1>');
  });
  const out = { steps: [] };
  const fail = function (e) {
    try { srv.close(); } catch (err) { }
    out.error = String((e && e.message) || e);
    done(out);
  };
  const run = function (js) { return win.webContents.executeJavaScript(js); };
  const sleep = function (ms) { return new Promise(function (r) { setTimeout(r, ms); }); };
  const rows = '(function(){var n=document.querySelectorAll("#sbTabs .sb-tab");' +
    'var titles=[];for(var i=0;i<n.length;i++){var t=n[i].querySelector(".sb-tab-title");titles.push(t?String(t.textContent||"").trim():"");}' +
    'var e=document.querySelector("#sbTabs .sb-empty");' +
    'return {rows:n.length,titles:titles,empty:e?String(e.textContent||"").trim():""};})()';
  const type = function (v) {
    return '(function(){var i=document.getElementById("sbSearch");i.value=' + JSON.stringify(v) + ';' +
      'i.dispatchEvent(new Event("input",{bubbles:true}));return true;})()';
  };
  srv.on('error', fail);
  srv.listen(0, '127.0.0.1', function () {
    const base = 'http://127.0.0.1:' + srv.address().port;
    out.base = base;
    run('window.__InfinityShell.history.clear(); window.__InfinityShell.open(' + JSON.stringify(base + '/alpha.html') + ',"current"); true')
      .then(function () { return sleep(1500); })
      .then(function () { return run('window.__InfinityShell.open(' + JSON.stringify(base + '/beta.html') + ',"newTab"); true'); })
      .then(function () { return sleep(1500); })
      .then(function () { return run('window.__InfinityShell.open(' + JSON.stringify(base + '/needle-url.html') + ',"newTab"); true'); })
      .then(function () { return sleep(1800); })
      .then(function () { return run(rows); })
      .then(function (r) {
        out.steps.push({ step: 'all-tabs', rows: r.rows, titles: r.titles });
        return run(type('beta'));
      })
      .then(function () { return run(rows); })
      .then(function (r) {
        out.steps.push({ step: 'title-match', rows: r.rows, titles: r.titles });
        return run(type('needle'));
      })
      .then(function () { return run(rows); })
      .then(function (r) {
        out.steps.push({ step: 'url-match', rows: r.rows, titles: r.titles });
        return run(type('zzz-nothing-matches'));
      })
      .then(function () { return run(rows); })
      .then(function (r) {
        out.steps.push({ step: 'miss', rows: r.rows, empty: r.empty });
        return run(type(''));
      })
      .then(function () { return run(rows); })
      .then(function (r) {
        out.steps.push({ step: 'cleared', rows: r.rows, titles: r.titles });
        try { srv.close(); } catch (e) { }
        done(out);
      })
      .catch(fail);
  });
}

function probeCollections(done) {
  const http = require('node:http');
  const pages = { '/one.html': 'One Page', '/two.html': 'Two Page' };
  const srv = http.createServer(function (req, res) {
    const name = pages[req.url.split('?')[0]] || 'Untitled';
    res.writeHead(200, { 'content-type': 'text/html; charset=utf-8', 'cache-control': 'no-store' });
    res.end('<!doctype html><meta charset="utf-8"><title>' + name + '</title><h1>' + name + '</h1>');
  });
  const out = { steps: [] };
  const fail = function (e) {
    try { srv.close(); } catch (err) { }
    out.error = String((e && e.message) || e);
    done(out);
  };
  const run = function (js) { return win.webContents.executeJavaScript(js); };
  const sleep = function (ms) { return new Promise(function (r) { setTimeout(r, ms); }); };
  /* read the page's own storage and the row it painted - not the probe's memory */
  const snap = '(function(){var raw=null;try{raw=localStorage.getItem("infinity.collections.v1");}catch(e){}' +
    'var cols=[];try{cols=JSON.parse(raw||"[]");}catch(e){cols=[];}' +
    'var rows=document.querySelectorAll(".internal-list .internal-row");' +
    'var titles=[];for(var i=0;i<rows.length;i++){var t=rows[i].querySelector(".internal-row-title");titles.push(t?String(t.textContent||"").trim():"");}' +
    'var inp=document.querySelector("[data-col-input]");' +
    'var toastEl=document.querySelector(".toast");' +
    'return {count:cols.length,names:cols.map(function(c){return c.name;}),tabs:cols.map(function(c){return (c.tabs||[]).length;}),' +
    'rows:rows.length,rowTitles:titles,editing:!!inp,editValue:inp?inp.value:"",toast:toastEl?String(toastEl.textContent||"").trim():""};})()';
  const clickSave = '(function(){var b=document.querySelector(".internal-head .btn.primary");if(!b){return "no-save-button";}b.click();return "ok";})()';
  const clickRename = '(function(){var b=document.querySelector("[data-col-rename]");if(!b){return "no-rename-button";}b.click();return "ok";})()';
  const commitRename = function (value) {
    return '(function(){var i=document.querySelector("[data-col-input]");if(!i){return "no-input";}' +
      'i.value=' + JSON.stringify(value) + ';' +
      'i.dispatchEvent(new KeyboardEvent("keydown",{key:"Enter",bubbles:true}));return "ok";})()';
  };
  const clickDelete = '(function(){var b=document.querySelectorAll(".internal-list .internal-row .internal-act");if(!b.length){return "no-row-button";}b[b.length-1].click();return "ok";})()';
  srv.on('error', fail);
  srv.listen(0, '127.0.0.1', function () {
    const base = 'http://127.0.0.1:' + srv.address().port;
    out.base = base;
    run('(function(){var c=window.__InfinityShell.collections;c.list().forEach(function(x){c.remove(x.id);});return c.list().length;})()')
      .then(function (n) { out.steps.push({ step: 'cleared', left: n }); return run('window.__InfinityShell.open(' + JSON.stringify(base + '/one.html') + ',"current"); true'); })
      .then(function () { return sleep(1400); })
      .then(function () { return run('window.__InfinityShell.open(' + JSON.stringify(base + '/two.html') + ',"newTab"); true'); })
      .then(function () { return sleep(1400); })
      .then(function () { return run('window.__InfinityShell.open("about:collections","newTab"); true'); })
      .then(function () { return sleep(900); })
      .then(function () { return run(clickSave); })
      .then(function (r) { out.steps.push({ step: 'save-clicked', result: r }); return sleep(400); })
      .then(function () { return run(snap); })
      .then(function (r) {
        out.steps.push({ step: 'saved', count: r.count, names: r.names, tabs: r.tabs, rows: r.rows, rowTitles: r.rowTitles });
        return run(clickRename);
      })
      .then(function (r) { out.steps.push({ step: 'rename-clicked', result: r }); return sleep(300); })
      .then(function () { return run(snap); })
      .then(function (r) {
        out.steps.push({ step: 'editor-open', editing: r.editing, value: r.editValue });
        return run(commitRename('Probe Collection'));
      })
      .then(function (r) { out.steps.push({ step: 'rename-committed', result: r }); return sleep(500); })
      .then(function () { return run(snap); })
      .then(function (r) {
        out.steps.push({ step: 'renamed', names: r.names, rows: r.rows, rowTitles: r.rowTitles });
        return run('window.__InfinityShell.collections.list()[0].name');
      })
      .then(function (n) {
        out.steps.push({ step: 'api-agrees', name: n });
        return new Promise(function (resolve) {
          win.webContents.once('did-finish-load', function () { resolve(true); });
          win.webContents.reload();
        });
      })
      .then(function () { return sleep(1800); })
      .then(function () { return run(snap); })
      .then(function (r) {
        out.steps.push({ step: 'after-reload', names: r.names });
        return run('window.__InfinityShell.open("about:collections","newTab"); true');
      })
      .then(function () { return sleep(900); })
      .then(function () { return run(snap); })
      .then(function (r) {
        out.steps.push({ step: 'row-after-reload', rows: r.rows, rowTitles: r.rowTitles });
        return run(clickRename);
      })
      .then(function () { return sleep(250); })
      .then(function () { return run(commitRename('   ')); })
      .then(function () { return sleep(500); })
      .then(function () { return run(snap); })
      .then(function (r) {
        out.steps.push({ step: 'empty-rejected', names: r.names, toast: r.toast });
        return run(clickDelete);
      })
      .then(function () { return sleep(400); })
      .then(function () { return run(snap); })
      .then(function (r) {
        out.steps.push({ step: 'deleted', count: r.count, rows: r.rows });
        try { srv.close(); } catch (e) { }
        done(out);
      })
      .catch(fail);
  });
}

function probeSettings(done) {
  const mode = String(process.env.INFINITY_SHELL_PROBE_SETTINGS || 'save');
  const js = mode === 'read'
    ? '(function(){var s=window.__InfinityShell;' +
      'var m=document.querySelector("[data-i18n=\'menu.about\']");' +
      'return {mode:"read",locale:s.settings.locale,theme:s.settings.themeMode,' +
      'themeApplied:document.documentElement.dataset.theme||"",' +
      'lang:document.documentElement.lang||"",' +
      'sidebar:s.settings.sidebar,collapsed:document.getElementById("body").classList.contains("sb-collapsed"),' +
      'home:s.settings.home,exitAsk:s.settings.exitAsk,' +
      'aboutLabel:m?String(m.textContent||"").trim():""};})()'
    : '(function(){var s=window.__InfinityShell;' +
      's.settings.locale="en-US";s.settings.themeMode="dark";s.settings.sidebar=false;' +
      's.settings.home="about:history";s.settings.exitAsk=false;' +
      's.saveSettings();' +
      'if(s.setLocale) s.setLocale("en-US");' +
      'var before={locale:s.settings.locale,theme:s.settings.themeMode,sidebar:s.settings.sidebar,home:s.settings.home,exitAsk:s.settings.exitAsk};' +
      'var raw="";try{raw=localStorage.getItem("infinity-shell-state")||"";}catch(e){}' +
      'return {mode:"save",settings:before,storeBytes:raw.length,' +
      'storeHasLocale:raw.indexOf(\'"locale":"en-US"\')>=0,' +
      'storeHasHome:raw.indexOf(\'"home":"about:history"\')>=0};})()';
  win.webContents.executeJavaScript(js).then(function (state) {
    state.profile = app.getPath('userData');
    done(state);
  }).catch(function (e) { done({ error: String((e && e.message) || e) }); });
}

/* INFINITY_SHELL_PROBE_PLAYZONE edits a zone the way the panel does - type a
 * name, pick a colour, switch the theme, add a second zone, close it - and reads
 * localStorage after every step. "panel.hidden === false" only proves the panel
 * opened; it cannot tell a working editor from a painted one. */
/* INFINITY_SHELL_PROBE_DOWNLOADS drives the download panel the way a user does:
 * add a url, watch bytes land on disk, press pause, prove the bytes stop
 * growing, press resume, prove they grow again, then cancel and prove the
 * partial file is gone. The engine has its own node-level test; this one proves
 * the panel is actually wired to it in the shipped window. */
function probeDownloads(done) {
  const http = require('node:http');
  const crypto = require('node:crypto');
  const seed = crypto.createHash('sha256').update('infinity-download-probe').digest();
  const big = Buffer.alloc(24 * 1024 * 1024);
  for (let i = 0; i < big.length; i += 1) { big[i] = seed[i % seed.length] ^ (i & 0xff); }
  const small = Buffer.from('infinity download probe line\n'.repeat(1500), 'utf8');
  const srv = http.createServer(function (req, res) {
    const body = String(req.url || '').indexOf('/small.bin') === 0 ? small : big;
    const m = /bytes=(\d+)-(\d*)/.exec(String(req.headers.range || ''));
    if (m) {
      const start = Number(m[1]);
      const end = m[2] ? Number(m[2]) : body.length - 1;
      res.writeHead(206, {
        'content-type': 'application/octet-stream',
        'content-length': end - start + 1,
        'accept-ranges': 'bytes',
        'content-range': 'bytes ' + start + '-' + end + '/' + body.length
      });
      let at = start;
      const pump = function () {
        if (at > end) { try { res.end(); } catch (e) { } return; }
        const n = Math.min(65536, end - at + 1);
        try { res.write(body.slice(at, at + n)); } catch (e) { return; }
        at += n;
        setTimeout(pump, 150);
      };
      pump();
      return;
    }
    res.writeHead(200, { 'content-type': 'application/octet-stream', 'content-length': body.length, 'accept-ranges': 'bytes' });
    res.end(body);
  });
  const out = { steps: {}, bigBytes: big.length, smallBytes: small.length, console: [] };
  const fail = function (e) {
    try { srv.close(); } catch (err) { }
    out.error = String((e && e.message) || e);
    done(out);
  };
  const run = function (code) { return win.webContents.executeJavaScript(code); };
  const sleep = function (ms) { return new Promise(function (r) { setTimeout(r, ms); }); };
  const read = function () {
    return run('(function(){var s=window.__InfinityShell;var st=s.downloads.state||{};var items=st.items||[];' +
      'var it=items[0]||null;var p=document.getElementById("dlpanel");' +
      'var btns=[].slice.call(document.querySelectorAll("#dlList [data-dl-action]")).map(function(b){return b.dataset.dlAction;}).join(",");' +
      'return {open:!p.hidden,count:items.length,status:it?it.status:"",received:it?it.received:0,total:it?it.total:0,' +
      'file:it?it.file:"",name:it?it.name:"",btns:btns,rows:document.querySelectorAll("#dlList .dl-item").length,' +
      'items:items.map(function(x){return {id:x.id,status:x.status,received:x.received,total:x.total,file:x.file,name:x.name};})};})()');
  };
  const press = function (action) {
    return run('(function(){var b=document.querySelector("#dlList [data-dl-action=\'' + action + '\']");' +
      'if(!b){return {clicked:false,error:"no button "};}try{b.click();}catch(e){return {clicked:false,error:String((e&&e.stack)||e)};}' +
      'return {clicked:true};})()');
  };
  const sizeOf = function (file) {
    try { return fs.statSync(file).size; } catch (e) { return -1; }
  };
  srv.on('error', fail);
  srv.listen(0, '127.0.0.1', function () {
    const base = 'http://127.0.0.1:' + srv.address().port;
    const bigUrl = base + '/blob.bin';
    const smallUrl = base + '/small.bin';
    out.urls = { big: bigUrl, small: smallUrl };
    run('(function(){var s=window.__InfinityShell;if(!s.state.tabs.length){s.open("about:home","current");}return true;})()')
      .then(function () { return sleep(900); })
      .then(function () { return run('(function(){document.getElementById("btn-downloads").click();return true;})()'); })
      .then(function () { return sleep(400); })
      .then(read)
      .then(function (v) { out.steps.open = v;
        return run('(function(){var i=document.getElementById("dlUrl");i.value=' + JSON.stringify(bigUrl) + ';' +
          'document.getElementById("dlAdd").click();return true;})()'); })
      .then(function () { return sleep(900); })
      .then(read)
      .then(function (v) { v.diskBytes = v.items[0] ? sizeOf(v.items[0].file) : -1;
        out.steps.started = v;
        return press('pause'); })
      .then(function (v) { out.steps.pauseClick = v; return sleep(400); })
      .then(read)
      .then(function (v) {
        v.diskBytes = v.items[0] ? sizeOf(v.items[0].file) : -1;
        out.steps.paused = v;
        return sleep(900);
      })
      .then(read)
      .then(function (v) {
        v.diskBytes = v.items[0] ? sizeOf(v.items[0].file) : -1;
        out.steps.frozen = v;
        return press('resume');
      })
      .then(function (v) { out.steps.resumeClick = v; return sleep(600); })
      .then(read)
      .then(function (v) { v.diskBytes = v.items[0] ? sizeOf(v.items[0].file) : -1;
        out.steps.resumed = v;
        return press('cancel'); })
      .then(function (v) { out.steps.cancelClick = v; return sleep(500); })
      .then(read)
      .then(function (v) {
        v.diskBytes = v.items[0] ? sizeOf(v.items[0].file) : -1;
        v.diskExists = v.items[0] ? fs.existsSync(v.items[0].file || '') : null;
        out.steps.canceled = v;
        return press('remove');
      })
      .then(function (v) { out.steps.removeClick = v; return sleep(400); })
      .then(read)
      .then(function (v) { out.steps.removed = v;
        return run('(function(){var i=document.getElementById("dlUrl");i.value=' + JSON.stringify(smallUrl) + ';' +
          'document.getElementById("dlAdd").click();return true;})()'); })
      .then(function () { return sleep(2200); })
      .then(read)
      .then(function (v) {
        out.steps.small = v;
        const it = v.items[0];
        if (it) {
          v.diskBytes = sizeOf(it.file);
          try { v.sha = crypto.createHash('sha256').update(fs.readFileSync(it.file)).digest('hex'); } catch (e) { v.sha = ''; }
        }
        out.smallShaExpected = crypto.createHash('sha256').update(small).digest('hex');
        try { srv.close(); } catch (e) { }
        done(out);
      })
      .catch(fail);
  });
}

function probePlayzone(done) {
  const http = require('node:http');
  const srv = http.createServer(function (req, res) {
    res.writeHead(200, { 'content-type': 'text/html; charset=utf-8', 'cache-control': 'no-store' });
    res.end('<!doctype html><meta charset="utf-8"><title>pz</title><h1>pz</h1>');
  });
  const out = { steps: {} };
  const fail = function (e) {
    try { srv.close(); } catch (err) { }
    out.error = String((e && e.message) || e);
    done(out);
  };
  const run = function (js) { return win.webContents.executeJavaScript(js); };
  const sleep = function (ms) { return new Promise(function (r) { setTimeout(r, ms); }); };
  const read = function () {
    return run('(function(){var s=window.__InfinityShell;var z=s.playzone;' +
      'var raw=null;try{raw=localStorage.getItem("infinity-shell-playzone");}catch(e){}' +
      'var d=null;try{d=raw?JSON.parse(raw):null;}catch(e){}' +
      'var p=document.getElementById("playzone");' +
      'var tile=document.getElementById("pzPreviewTile");' +
      'var st=z.state||{};' +
      'var zone=null;if(d&&d.zones){for(var i=0;i<d.zones.length;i++){if(d.zones[i].id===d.activeId){zone=d.zones[i];}}}' +
      'return {open:!p.hidden,attr:document.documentElement.getAttribute("data-pz-open")||"",' +
      'count:(st.zones||[]).length,activeId:st.activeId||"",themeAttr:p.dataset.pzTheme||"",' +
      'previewName:(document.getElementById("pzPreviewName")||{}).textContent||"",' +
      'previewBg:(tile&&tile.style.background)||"",' +
      'options:[].slice.call(document.querySelectorAll("#pzSelect option")).length,' +
      'saved:d?{open:!!d.open,count:(d.zones||[]).length,zone:zone}:null};})()');
  };
  srv.on('error', fail);
  srv.listen(0, '127.0.0.1', function () {
    const base = 'http://127.0.0.1:' + srv.address().port;
    out.url = base + '/pz.html';
    run('window.__InfinityShell.open(' + JSON.stringify(out.url) + ',"current");true')
      .then(function () { return sleep(1200); })
      .then(function () { return run('(function(){document.getElementById("btn-playzone").click();return true;})()'); })
      .then(function () { return sleep(500); })
      .then(read)
      .then(function (v) { out.steps.open = v;
        return run('(function(){var i=document.getElementById("pzName");i.value="Probe Zone A";' +
          'i.dispatchEvent(new Event("input",{bubbles:true}));return true;})()'); })
      .then(function () { return sleep(300); })
      .then(read)
      .then(function (v) { out.steps.name = v;
        return run('(function(){var i=document.getElementById("pzPrimary");i.value="#ff8800";' +
          'i.dispatchEvent(new Event("input",{bubbles:true}));return true;})()'); })
      .then(function () { return sleep(300); })
      .then(read)
      .then(function (v) { out.steps.primary = v;
        return run('(function(){var b=document.querySelector("#pzTheme [data-pz-theme=light]");' +
          'if(!b){return false;}b.click();return true;})()'); })
      .then(function (ok) { out.steps.themeClicked = ok; return sleep(300); })
      .then(read)
      .then(function (v) { out.steps.theme = v;
        return run('(function(){document.getElementById("pz-new").click();return true;})()'); })
      .then(function () { return sleep(400); })
      .then(read)
      .then(function (v) { out.steps.newZone = v;
        return run('(function(){document.getElementById("pz-close").click();return true;})()'); })
      .then(function () { return sleep(300); })
      .then(read)
      .then(function (v) { out.steps.closed = v; try { srv.close(); } catch (e) { } done(out); })
      .catch(fail);
  });
}

/* INFINITY_SHELL_PROBE_REOPEN answers the promise Ctrl+Shift+T makes: the tab
 * you just closed comes back with its URL and title, and an empty stack says so
 * instead of doing nothing. Every close goes through the strip's own close
 * button, and every reopen through the advertised key (or the menu row), so
 * what is measured is the user's path - not the probe calling closeTab/reopen. */
function probeReopen(done) {
  const http = require('node:http');
  const pages = { '/alpha.html': 'Alpha Report', '/beta.html': 'Beta Notes', '/gamma.html': 'Gamma Sheet' };
  const srv = http.createServer(function (req, res) {
    const name = pages[req.url.split('?')[0]] || 'Untitled';
    res.writeHead(200, { 'content-type': 'text/html; charset=utf-8', 'cache-control': 'no-store' });
    res.end('<!doctype html><meta charset="utf-8"><title>' + name + '</title><h1>' + name + '</h1>');
  });
  const out = { steps: {} };
  const fail = function (e) {
    try { srv.close(); } catch (err) { }
    out.error = String((e && e.message) || e);
    done(out);
  };
  const run = function (js) { return win.webContents.executeJavaScript(js); };
  const sleep = function (ms) { return new Promise(function (r) { setTimeout(r, ms); }); };
  /* read the shell's own state and the strip it painted */
  const snap = '(function(){var s=window.__InfinityShell;var st=s.state||{};' +
    'var tabs=(st.tabs||[]).map(function(t){return {id:t.id,url:t.url,title:t.title,kind:t.kind};});' +
    'var nodes=document.querySelectorAll("#tabs .tab");' +
    'var closeBtns=document.querySelectorAll("#tabs .tab .tab-close");' +
    'var toastEl=document.querySelector(".toast");' +
    'return {tabs:tabs,count:tabs.length,nodes:nodes.length,closeBtns:closeBtns.length,' +
    'activeId:st.activeTab||"",closed:(s.closed.list()||[]).map(function(c){return c.url;}),' +
    'closedMax:s.closed.max,toast:toastEl?String(toastEl.textContent||"").trim():""};})()';
  /* press the strip's close button on the tab whose URL contains the given path */
  const closeByUrl = function (suffix) {
    return '(function(){var s=window.__InfinityShell;var st=s.state||{};' +
      'var t=(st.tabs||[]).filter(function(x){return String(x.url||"").indexOf(' + JSON.stringify(suffix) + ') >= 0;})[0];' +
      'if(!t){return "no-such-tab";}' +
      'var el=document.querySelector("#tabs .tab[data-tab-id=\\"" + t.id + "\\"]");' +
      'if(!el){return "no-tab-node";}' +
      'var b=el.querySelector(".tab-close");if(!b){return "no-close-button";}' +
      'b.click();return "ok";})()';
  };
  const pressReopenKey = '(function(){var ev=new KeyboardEvent("keydown",{key:"T",ctrlKey:true,shiftKey:true,bubbles:true,cancelable:true});' +
    'document.dispatchEvent(ev);return ev.defaultPrevented;})()';
  const clickMenuRow = '(function(){var b=document.querySelector("[data-action=\\"reopen-tab\\"]");' +
    'if(!b){return "no-menu-row";}' +
    'var m=document.getElementById("btn-menu");if(m){m.click();}' +
    'b.click();return "ok";})()';
  srv.on('error', fail);
  srv.listen(0, '127.0.0.1', function () {
    const base = 'http://127.0.0.1:' + srv.address().port;
    out.base = base;
    run(snap)
      .then(function (v) { out.steps.initial = { count: v.count, closed: v.closed, max: v.closedMax }; return run('window.__InfinityShell.open(' + JSON.stringify(base + '/alpha.html') + ',"newTab"); true'); })
      .then(function () { return sleep(900); })
      .then(function () { return run('window.__InfinityShell.open(' + JSON.stringify(base + '/beta.html') + ',"newTab"); true'); })
      .then(function () { return sleep(900); })
      .then(function () { return run('window.__InfinityShell.open(' + JSON.stringify(base + '/gamma.html') + ',"newTab"); true'); })
      .then(function () { return sleep(900); })
      .then(function () { return run(snap); })
      .then(function (v) { out.steps.opened = { count: v.count, nodes: v.nodes, urls: v.tabs.map(function (t) { return t.url; }) };
        return run(closeByUrl('/gamma.html')); })
      .then(function (r) { out.steps.closedGamma = r; return sleep(500); })
      .then(function () { return run(snap); })
      .then(function (v) { out.steps.afterFirstClose = { count: v.count, nodes: v.nodes, closed: v.closed };
        return run(closeByUrl('/beta.html')); })
      .then(function (r) { out.steps.closedBeta = r; return sleep(500); })
      .then(function () { return run(snap); })
      .then(function (v) { out.steps.afterSecondClose = { count: v.count, closed: v.closed };
        return run(pressReopenKey); })
      .then(function (prevented) { out.steps.keyPrevented = prevented; return sleep(1000); })
      .then(function () { return run(snap); })
      .then(function (v) { out.steps.reopenedFirst = { count: v.count, nodes: v.nodes, urls: v.tabs.map(function (t) { return t.url; }),
        activeUrl: (v.tabs.filter(function (t) { return t.id === v.activeId; })[0] || {}).url || '',
        activeTitle: (v.tabs.filter(function (t) { return t.id === v.activeId; })[0] || {}).title || '',
        closed: v.closed, toast: v.toast };
        return run(pressReopenKey); })
      .then(function () { return sleep(1000); })
      .then(function () { return run(snap); })
      .then(function (v) { out.steps.reopenedSecond = { count: v.count, urls: v.tabs.map(function (t) { return t.url; }), closed: v.closed, toast: v.toast };
        return run(closeByUrl('/alpha.html')); })
      .then(function (r) { out.steps.closedAlpha = r; return sleep(500); })
      .then(function () { return run(snap); })
      .then(function (v) { out.steps.beforeMenu = { count: v.count, closed: v.closed }; return run(clickMenuRow); })
      .then(function (r) { out.steps.menuClicked = r; return sleep(1000); })
      .then(function () { return run(snap); })
      .then(function (v) { out.steps.reopenedByMenu = { count: v.count, urls: v.tabs.map(function (t) { return t.url; }), closed: v.closed };
        return run(pressReopenKey); })
      .then(function () { return sleep(600); })
      .then(function () { return run(snap); })
      .then(function (v) { out.steps.emptyStack = { count: v.count, closed: v.closed, toast: v.toast };
        /* cap: thirteen cheap internal tabs, closed one by one, must leave 12 */
        return run('(function(){var s=window.__InfinityShell;for(var i=0;i<13;i++){s.open("about:home","newTab");}return s.state.tabs.length;})()'); })
      .then(function () { return sleep(1200); })
      .then(function () { return run('(function(){var s=window.__InfinityShell;var ids=s.state.tabs.filter(function(t){return t.url==="about:home";}).map(function(t){return t.id;});' +
        'var n=0;for(var i=0;i<ids.length;i++){var el=document.querySelector("#tabs .tab[data-tab-id=\\"" + ids[i] + "\\"]");' +
        'if(!el){continue;}var b=el.querySelector(".tab-close");if(!b){continue;}b.click();n++;}return {clicked:n,ids:ids.length};})()'); })
      .then(function (r) { out.steps.capClosed = r; return sleep(900); })
      .then(function () { return run(snap); })
      .then(function (v) { out.steps.capped = { closed: v.closed.length, max: v.closedMax, count: v.count }; try { srv.close(); } catch (e) { } done(out); })
      .catch(fail);
  });
}

/* INFINITY_SHELL_PROBE_UIACTS drives three things a user can click that had no
 * evidence: dragging a tab to a new position, the session "save now"/"clear"
 * pair inside the settings dialog, and "reset to defaults". Every step is read
 * back from the store or the DOM afterwards - never from the click itself. */
function probeUiActions(done) {
  const http = require('node:http');
  const srv = http.createServer(function (req, res) {
    const name = String(req.url || '/').replace(/^\//, '').replace(/\.html$/, '') || 'page';
    res.writeHead(200, { 'content-type': 'text/html; charset=utf-8', 'cache-control': 'no-store' });
    res.end('<!doctype html><meta charset="utf-8"><title>' + name + '</title><h1>' + name + '</h1>');
  });
  const out = { steps: {} };
  const fail = function (e) {
    try { srv.close(); } catch (err) { }
    out.error = String((e && e.message) || e);
    done(out);
  };
  const run = function (js) { return win.webContents.executeJavaScript(js); };
  const sleep = function (ms) { return new Promise(function (r) { setTimeout(r, ms); }); };
  const open = function (u, where) {
    return run('window.__InfinityShell.open(' + JSON.stringify(u) + ',' + JSON.stringify(where) + ');true');
  };
  srv.on('error', fail);
  srv.listen(0, '127.0.0.1', function () {
    const base = 'http://127.0.0.1:' + srv.address().port;
    const urls = [base + '/alpha.html', base + '/beta.html', base + '/gamma.html'];
    out.urls = urls;
    run('window.__InfinityShell.history.clear();true')
      .then(function () { return open(urls[0], 'current'); })
      .then(function () { return sleep(1200); })
      .then(function () { return open(urls[1], 'newTab'); })
      .then(function () { return sleep(1200); })
      .then(function () { return open(urls[2], 'newTab'); })
      .then(function () { return sleep(1500); })
      .then(function () { return run('(function(){var s=window.__InfinityShell;' +
        'var strip=document.getElementById("tabs");' +
        'var nodes=[].slice.call(strip.querySelectorAll(".tab"));' +
        'var order0=nodes.map(function(n){return n.dataset.tabId;});' +
        'var last=nodes[nodes.length-1],first=nodes[0];' +
        'var rl=last.getBoundingClientRect(),rf=first.getBoundingClientRect();' +
        'var sx=rl.left+rl.width/2,sy=rl.top+rl.height/2,tx=rf.left+2;' +
        'function ev(type,x,y,node){var e=new PointerEvent(type,{bubbles:true,cancelable:true,composed:true,' +
        'clientX:x,clientY:y,pointerId:7,pointerType:"mouse",isPrimary:true,button:0,buttons:type==="pointerup"?0:1});' +
        '(node||window).dispatchEvent(e);}' +
        'ev("pointerdown",sx,sy,last);ev("pointermove",sx-12,sy,window);ev("pointermove",tx,sy,window);' +
        'var mid=s.state.tabs.map(function(t){return t.id;});' +
        'ev("pointerup",tx,sy,window);' +
        'return {order0:order0,mid:mid,lastId:last.dataset.tabId};})()'); })
      .then(function (drag) { out.steps.drag = drag; return sleep(700); })
      .then(function () { return run('(function(){var s=window.__InfinityShell;var strip=document.getElementById("tabs");' +
        'return {state:s.state.tabs.map(function(t){return t.id;}),' +
        'dom:[].slice.call(strip.querySelectorAll(".tab")).map(function(n){return n.dataset.tabId;})};})()'); })
      .then(function (after) {
        out.steps.dragAfter = after;
        return run('(function(){document.getElementById("btn-sb-settings").click();' +
          'return {overlay:!document.getElementById("overlay").hidden,' +
          'dialog:!document.getElementById("dialog-settings").hidden};})()');
      })
      .then(function (dlg) { out.steps.dialogOpen = dlg; return sleep(250); })
      .then(function () { return run('(function(){var info=document.getElementById("sessionInfo");' +
        'var before=info?String(info.textContent||""):"";' +
        'document.getElementById("btn-session-save").click();' +
        'var raw=null;try{raw=localStorage.getItem("infinity-shell-session");}catch(e){}' +
        'var snap=null;try{snap=raw?JSON.parse(raw):null;}catch(e){}' +
        'var info2=document.getElementById("sessionInfo");' +
        'return {before:before,saved:!!snap,tabs:snap?snap.tabs.length:-1,' +
        'activeId:snap?String(snap.activeTabId||""):"",info:info2?String(info2.textContent||""):""};})()'); })
      .then(function (save) { out.steps.sessionSave = save; return sleep(250); })
      .then(function () { return run('(function(){document.getElementById("btn-session-clear").click();' +
        'var raw="x";try{raw=localStorage.getItem("infinity-shell-session");}catch(e){}' +
        'var info=document.getElementById("sessionInfo");' +
        'return {cleared:raw===null,info:info?String(info.textContent||""):""};})()'); })
      .then(function (clr) { out.steps.sessionClear = clr; return sleep(250); })
      .then(function () { return run('(function(){var d=document.getElementById("dialog-settings");' +
        'var lb=d.querySelector("[data-locale-set=en-US]"),tb=d.querySelector("[data-theme-set=light]");' +
        'if(lb){lb.click();}if(tb){tb.click();}' +
        'return {clicked:!!lb&&!!tb,locale:window.__InfinityShell.settings.locale,' +
        'lang:document.documentElement.lang||"",theme:document.documentElement.dataset.theme||""};})()'); })
      .then(function (pre) { out.steps.beforeReset = pre; return sleep(400); })
      .then(function () { return run('(function(){document.getElementById("btn-reset").click();' +
        'var s=window.__InfinityShell;var store="";' +
        'try{store=String((JSON.parse(localStorage.getItem("infinity-shell-state")||"{}").locale)||"");}catch(e){store="ERR";}' +
        'return {locale:s.settings.locale,themeMode:s.settings.themeMode,' +
        'lang:document.documentElement.lang||"",theme:document.documentElement.dataset.theme||"",' +
        'home:s.settings.home,homeInput:document.getElementById("setHome").value,storeLocale:store};})()'); })
      .then(function (reset) { out.steps.reset = reset; return sleep(250); })
      .then(function () { try { srv.close(); } catch (e) { } done(out); })
      .catch(fail);
  });
}

function probeLibrary(done) {
  const mode = String(process.env.INFINITY_SHELL_PROBE_LIB || 'save');
  const target = 'https://example.com/probe';
  const js = mode === 'read'
    ? '(function(){var s=window.__InfinityShell;var favs=s.favorites.list();var cols=s.collections.list();' +
      'return {mode:"read",favs:favs.length,cols:cols.length,' +
      'hasTarget:s.favorites.has(' + JSON.stringify(target) + '),' +
      'colNames:cols.map(function(c){return c.name;}),' +
      'colTabs:cols.length?cols[0].tabs.length:-1};})()'
    : '(function(){var s=window.__InfinityShell;' +
      'var before={favs:s.favorites.list().length,cols:s.collections.list().length};' +
      'if(!s.favorites.has(' + JSON.stringify(target) + ')) s.favorites.toggle(' + JSON.stringify(target) + ');' +
      'var col=s.collections.save("probe-collection");' +
      'var raw={};try{raw.settings=!!localStorage.getItem("infinity-shell-state");' +
      'raw.collections=!!localStorage.getItem("infinity.collections.v1");' +
      'raw.items=localStorage.length;}catch(e){raw.error=String(e&&e.message||e);}' +
      'return {mode:"save",before:before,' +
      'after:{favs:s.favorites.list().length,cols:s.collections.list().length},' +
      'hasTarget:s.favorites.has(' + JSON.stringify(target) + '),' +
      'savedCol:!!col,colName:col?col.name:"",colTabs:col?col.tabs.length:-1,raw:raw};})()';
  win.webContents.executeJavaScript(js).then(function (state) {
    state.profile = app.getPath('userData');
    done(state);
  }).catch(function (e) { done({ error: String((e && e.message) || e) }); });
}

/* INFINITY_SHELL_PROBE_TOOLBAR clicks the toolbar the way a user does. Each
 * button is read back from state afterwards: back/forward must move the tab's
 * own history pointer, reload must make the guest load again, the star must
 * change the favorites store, home must go where the setting says, and the
 * playzone button must open the panel it advertises. */
function probeToolbar(done) {
  const http = require('node:http');
  const srv = http.createServer(function (req, res) {
    const name = req.url.indexOf('/b.html') === 0 ? 'Second Page' : 'First Page';
    res.writeHead(200, { 'content-type': 'text/html; charset=utf-8', 'cache-control': 'no-store' });
    res.end('<!doctype html><meta charset="utf-8"><title>' + name + '</title><h1>' + name + '</h1>');
  });
  const out = { steps: [] };
  const fail = function (e) {
    try { srv.close(); } catch (err) { }
    out.error = String((e && e.message) || e);
    done(out);
  };
  const run = function (js) { return win.webContents.executeJavaScript(js); };
  const sleep = function (ms) { return new Promise(function (r) { setTimeout(r, ms); }); };
  const activeUrl = 'var s=window.__InfinityShell.state;var t=s.tabs.filter(function(x){return x.id===s.activeTab;})[0]||{};t.url||""';
  srv.on('error', fail);
  srv.listen(0, '127.0.0.1', function () {
    const base = 'http://127.0.0.1:' + srv.address().port;
    const a = base + '/a.html';
    const b = base + '/b.html';
    out.a = a;
    out.b = b;
    run('window.__InfinityShell.history.clear(); window.__InfinityShell.open(' + JSON.stringify(a) + ',"current"); true')
      .then(function () { return sleep(1800); })
      .then(function () { return run('window.__InfinityShell.open(' + JSON.stringify(b) + ',"current"); true'); })
      .then(function () { return sleep(1800); })
      .then(function () { return run(activeUrl); })
      .then(function (url) {
        out.steps.push({ step: 'opened', url: url });
        return run('document.getElementById("btn-back").click(); true');
      })
      .then(function () { return sleep(1800); })
      .then(function () { return run(activeUrl); })
      .then(function (url) {
        out.steps.push({ step: 'back', url: url });
        return run('document.getElementById("btn-forward").click(); true');
      })
      .then(function () { return sleep(1800); })
      .then(function () { return run(activeUrl); })
      .then(function (url) {
        out.steps.push({ step: 'forward', url: url });
        /* Count real guest loads: a reload that only repaints the view would
         * leave the counter at zero. */
        return run('(function(){var w=document.querySelector("webview");window.__probeLoads=0;' +
          'if(w){w.addEventListener("did-start-loading",function(){window.__probeLoads++;});}' +
          'document.getElementById("btn-reload").click();return true;})()');
      })
      .then(function () { return sleep(2500); })
      .then(function () { return run('window.__probeLoads|0'); })
      .then(function (loads) {
        out.steps.push({ step: 'reload', loads: loads });
        return run('(function(){var s=window.__InfinityShell;var u=document.querySelector("#address").value||"";' +
          'var before=s.favorites.has(u);document.getElementById("btn-favorite").click();' +
          'var after=s.favorites.has(u);return {url:u,before:before,after:after};})()');
      })
      .then(function (fav) {
        out.steps.push({ step: 'favorite', fav: fav });
        return run('(function(){var s=window.__InfinityShell;var u=document.querySelector("#address").value||"";' +
          'document.getElementById("btn-favorite").click();return {url:u,after:s.favorites.has(u)};})()');
      })
      .then(function (fav2) {
        out.steps.push({ step: 'unfavorite', fav: fav2 });
        return run('(function(){var p=document.getElementById("playzone");' +
          'var before=!!(p&&!p.hidden);document.getElementById("btn-playzone").click();' +
          'var after=!!(p&&!p.hidden);return {before:before,after:after};})()');
      })
      .then(function (pz) {
        out.steps.push({ step: 'playzone', pz: pz });
        return run('(function(){document.getElementById("btn-playzone").click();' +
          'var p=document.getElementById("playzone");return !!(p&&!p.hidden);})()');
      })
      .then(function (pzClosed) {
        out.steps.push({ step: 'playzone-closed', open: pzClosed });
        return run('(function(){document.getElementById("btn-home").click();' +
          'return window.__InfinityShell.settings.home||"";})()');
      })
      .then(function (home) {
        out.homeSetting = home;
        return sleep(1800);
      })
      .then(function () { return run(activeUrl); })
      .then(function (url) {
        out.steps.push({ step: 'home', url: url });
        /* The chrome around the page: sidebar, tab list, menu and the protocol
         * inspector all have buttons and none of them had evidence. */
        /* The class lives on #body, not on document.body: reading the wrong
         * element would "pass" whatever happened. */
        return run('(function(){var h=document.getElementById("body");' +
          'var b=document.getElementById("btn-sidebar");' +
          'var collapsed0=h.classList.contains("sb-collapsed");' +
          'b.click();var collapsed1=h.classList.contains("sb-collapsed");' +
          'b.click();var collapsed2=h.classList.contains("sb-collapsed");' +
          'return {collapsed0:collapsed0,collapsed1:collapsed1,collapsed2:collapsed2};})()');
      })
      .then(function (sb) {
        out.steps.push({ step: 'sidebar', sidebar: sb });
        return run('(function(){document.getElementById("btn-tab-list").click();' +
          'var a=document.activeElement||{};' +
          'return {collapsed:document.getElementById("body").classList.contains("sb-collapsed"),focus:a.id||""};})()');
      })
      .then(function (tl) {
        out.steps.push({ step: 'tab-list', tabList: tl });
        return run('(function(){var m=document.getElementById("menu");' +
          'document.getElementById("btn-menu").click();var open1=!m.hidden;' +
          'document.getElementById("btn-menu").click();var open2=!m.hidden;' +
          'return {open1:open1,open2:open2};})()');
      })
      .then(function (mn) {
        out.steps.push({ step: 'menu', menu: mn });
        return run('(function(){var m=document.getElementById("menu");' +
          'document.getElementById("btn-menu").click();' +
          'var it=m.querySelector("[data-action=\'protocol\']");if(it){it.click();}' +
          'var d=document.getElementById("devtools");' +
          'return {menuHidden:!!m.hidden,panelOpen:!!(d&&!d.hidden),' +
          'tab:(document.querySelector(".dt-tab.active")||{}).dataset?((document.querySelector(".dt-tab.active")||{}).dataset.dt||""):""};})()');
      })
      .then(function (dt) {
        out.steps.push({ step: 'protocol-panel', devtools: dt });
        return run('(function(){var log=document.getElementById("dtLog");' +
          'var before=(log.textContent||"").length;' +
          'document.getElementById("dt-simulate").click();' +
          'var after=(log.textContent||"").length;' +
          'document.getElementById("dt-clear").click();' +
          'var cleared=(log.textContent||"").length;' +
          'return {before:before,after:after,cleared:cleared};})()');
      })
      .then(function (dtl) {
        out.steps.push({ step: 'protocol-simulate', log: dtl });
        try { srv.close(); } catch (e) { }
        done(out);
      })
      .catch(fail);
  });
}

function probeApps(done) {
  /* The dev tree has every product, but the installed QA has only Infinity
   * Cloud, so the card to click is a parameter: the same probe then proves the
   * shipped product starts from the shipped shell. */
  const app = process.env.INFINITY_SHELL_PROBE_APP_ID || 'int';
  const scheme = {
    inc: 'inc://cloud',
    ipm: 'inc://installer',
    int: 'inc://toolbox',
    ifm: 'inc://files'
  }[app] || ('inc://' + app);
  const js = 'window.__InfinityShell.open(' + JSON.stringify(scheme) + ',"current"); true';
  win.webContents.executeJavaScript(js).then(function () {
    const deadline = Date.now() + 30000;
    const step = function () {
      const read = 'window.__InfinityShell.state.appUrls[' + JSON.stringify(app) + '] || ""';
      win.webContents.executeJavaScript(read).then(function (url) {
        if (!url && Date.now() < deadline) { setTimeout(step, 500); return; }
        win.webContents.executeJavaScript(
          '(function(){var s=window.__InfinityShell.state;' +
          'var t=s.tabs.filter(function(x){return x.id===s.activeTab;})[0]||{};' +
          'return {url:' + JSON.stringify(url) + ',' +
          'tabUrl:t.url||"",tabKind:t.kind||"",' +
          'pending:!!s.appPending[' + JSON.stringify(app) + '],' +
          'error:s.appErrors[' + JSON.stringify(app) + ']||"",' +
          'webviews:document.querySelectorAll("webview").length};})()'
        ).then(function (state) {
          state.app = app;
          state.hostUrl = productUrls[app] || '';
          state.procAlive = !!productProcs[app];
          state.candidates = productCliCandidates(app).map(function (c) { var ok = false; try { ok = fs.existsSync(c); } catch (e) { } return (ok ? 'FOUND ' : 'no    ') + c; });
          state.execPath = process.execPath;
          /* The tab having a url proves the host answered; it does not prove the
           * product is serving. Ask it over HTTP while it is still running, from
           * here rather than from the page: a file:// page cannot fetch loopback. */
          probeHttpGet(state.hostUrl, function (httpState) {
            state.http = httpState;
            done(state);
          });
        }).catch(function (e) { done({ error: String((e && e.message) || e) }); });
      }).catch(function (e) { done({ error: String((e && e.message) || e) }); });
    };
    step();
  }).catch(function (e) { done({ error: String((e && e.message) || e) }); });
}

/* INFINITY_SHELL_PROBE_DEVTOOLS sends the real bridge message the F12 key
 * sends and waits for the host's answer, so "开发者工具" is proven wired rather
 * than assumed. It asks the host to close, not open. */
function probeDevtools(done) {
  const run = function (js) { return win.webContents.executeJavaScript(js); };
  const started = Date.now();
  run('window.__InfinityShell.send("shell.devtools",{open:false,tab:"shell"}); true')
    .then(function () {
      const poll = function () {
        return run('JSON.stringify(window.__InfinityShell.state.devtoolsHost || null)').then(function (raw) {
          let parsed = null;
          try { parsed = raw ? JSON.parse(raw) : null; } catch (e) { parsed = null; }
          if (parsed || Date.now() - started > 6000) {
            done({ reply: parsed, open: !!((parsed || {}).open), target: (parsed || {}).target || '', error: (parsed || {}).error || '' });
            return;
          }
          return new Promise(function (r) { setTimeout(r, 250); }).then(poll);
        });
      };
      return poll();
    })
    .catch(function (e) { done({ error: String((e && e.message) || e) }); });
}

/* INFINITY_SHELL_PROBE_INTERNAL checks the three internal pages that used to be
 * fake menu entries: history has to have recorded the pages the probe really
 * opened, a favorite has to survive a toggle, and a collection has to hold the
 * window's tabs and restore them. The pages are read through the DOM, so this
 * fails if the markup stops rendering even when the stores are fine. */
function probeInternal(done) {
  const http = require('node:http');
  const srv = http.createServer(function (req, res) {
    const name = req.url.indexOf('/b.html') === 0 ? 'Second Page' : 'First Page';
    res.writeHead(200, { 'content-type': 'text/html; charset=utf-8', 'cache-control': 'no-store' });
    res.end('<!doctype html><meta charset="utf-8"><title>' + name + '</title><h1>' + name + '</h1>');
  });
  const fail = function (e) {
    try { srv.close(); } catch (err) { }
    done({ error: String((e && e.message) || e) });
  };
  srv.on('error', fail);
  srv.listen(0, '127.0.0.1', function () {
    const base = 'http://127.0.0.1:' + srv.address().port;
    const a = base + '/a.html';
    const b = base + '/b.html';
    const run = function (js) { return win.webContents.executeJavaScript(js); };
    run('window.__InfinityShell.history.clear(); window.__InfinityShell.open(' + JSON.stringify(a) + ',"current"); true')
      .then(function () { return new Promise(function (r) { setTimeout(r, 1600); }); })
      .then(function () { return run('window.__InfinityShell.open(' + JSON.stringify(b) + ',"current"); true'); })
      .then(function () { return new Promise(function (r) { setTimeout(r, 1600); }); })
      .then(function () {
        return run(
          '(function(){var s=window.__InfinityShell;' +
          'var h=s.history.list();' +
          'var favBefore=s.favorites.list().length;' +
          's.favorites.toggle(' + JSON.stringify(a) + ');' +
          'var favAfter=s.favorites.list().length;' +
          'var col=s.collections.save("probe collection");' +
          's.open("about:history","current");' +
          'return {history:h.map(function(x){return x.url;}),' +
          'favBefore:favBefore,favAfter:favAfter,' +
          'colId:col?col.id:"",colTabs:col?col.tabs.length:0,' +
          'collections:s.collections.list().length};})()'
        );
      })
      .then(function (state) { return new Promise(function (r) { setTimeout(function () { r(state); }, 700); }); })
      .then(function (state) {
        return run(
          '(function(){var root=document.querySelector(".view:not([hidden]) .internal");' +
          'return {page:!!root,' +
          'title:root?String((root.querySelector("h1")||{}).textContent||""):"",' +
          'rows:root?root.querySelectorAll(".internal-row").length:0,' +
          'count:root?String((root.querySelector(".internal-count")||{}).textContent||""):"",' +
          'body:root?String(root.textContent||"").slice(0,240):""};})()'
        ).then(function (dom) {
          state.historyPage = dom;
          /* One row can be dropped without wiping the list: the probe presses
           * the row's own button and compares the store, then the rows. */
          return run('(function(){var s=window.__InfinityShell;' +
            'var btn=document.querySelector(".view:not([hidden]) .internal-list .internal-row .internal-act");' +
            'var before=s.history.list().length;' +
            'if(btn){btn.click();}' +
            'return {clicked:!!btn,before:before};})()')
            .then(function (r) {
              state.historyDelete = r;
              return new Promise(function (res) { setTimeout(res, 500); });
            })
            .then(function () {
              return run('(function(){var s=window.__InfinityShell;' +
                'var root=document.querySelector(".view:not([hidden]) .internal");' +
                'return {after:s.history.list().length,' +
                'rows:root?root.querySelectorAll(".internal-row").length:0};})()');
            })
            .then(function (r) {
              state.historyDelete.after = r.after;
              state.historyDelete.rows = r.rows;
              return run('window.__InfinityShell.open("about:favorites","current"); true');
            })
            .then(function () { return new Promise(function (r) { setTimeout(r, 600); }); })
            .then(function () {
              return run(
                '(function(){var root=document.querySelector(".view:not([hidden]) .internal");' +
                'return {page:!!root,rows:root?root.querySelectorAll(".internal-row").length:0};})()'
              );
            })
            .then(function (favDom) {
              state.favoritesPage = favDom;
              return run('window.__InfinityShell.open("about:collections","current"); true')
                .then(function () { return new Promise(function (r) { setTimeout(r, 600); }); })
                .then(function () {
                  return run(
                    '(function(){var root=document.querySelector(".view:not([hidden]) .internal");' +
                    'return {page:!!root,rows:root?root.querySelectorAll(".internal-row").length:0};})()'
                  );
                });
            })
            .then(function (colDom) {
              state.collectionsPage = colDom;
              /* The profile page is the one place the user can write something
               * down, so the probe types a name, saves it, and reads it back
               * from the store - a page that renders but saves nothing would
               * still pass a DOM-only check. */
              return run('window.__InfinityShell.open("about:profile","current"); true')
                .then(function () { return new Promise(function (r) { setTimeout(r, 600); }); })
                .then(function () {
                  return run(
                    '(function(){var inp=document.querySelector("#pfName");' +
                    'var btn=document.querySelector("#pfSave");' +
                    'if(inp){inp.value="Probe User";}' +
                    'if(btn){btn.click();}' +
                    'var root=document.querySelector(".view:not([hidden]) .internal");' +
                    'return {page:!!root,' +
                    'title:root?String((root.querySelector("h1")||{}).textContent||""):"",' +
                    'hasName:!!inp,hasSave:!!btn,' +
                    'facts:root?root.querySelectorAll(".profile-fact").length:0,' +
                    'saved:((window.__InfinityShell.settings.profile||{}).name)||""};})()'
                  );
                })
                .then(function (pfDom) {
                  state.profilePage = pfDom;
                  return run('window.__InfinityShell.open("about:extensions","current"); true')
                    .then(function () { return new Promise(function (r) { setTimeout(r, 600); }); })
                    .then(function () {
                      return run(
                        '(function(){var root=document.querySelector(".view:not([hidden]) .internal");' +
                        'return {page:!!root,' +
                        'title:root?String((root.querySelector("h1")||{}).textContent||""):"",' +
                        'rows:root?root.querySelectorAll(".internal-row").length:0,' +
                        'note:root?String((root.querySelector(".internal-empty")||{}).textContent||""):""};})()'
                      );
                    });
                })
                .then(function (extDom) {
                  state.extensionsPage = extDom;
                  try { srv.close(); } catch (err) { }
                  done(state);
                });
            });
        });
      })
      .catch(fail);
  });
}

/* INFINITY_SHELL_PROBE_DL proves the built-in download manager end to end:
 * the page's own toolbar button and URL box drive it, the frame crosses the
 * bridge, main.js queues the transfer, and a real file lands on disk. A value
 * of "1" starts a local range-capable server, so the check needs no network. */
let probeExpected = null;
function probeDownloadServer(slow, cb) {
  const http = require('node:http');
  const payload = Buffer.alloc((slow ? 24 : 6) * 1024 * 1024, 0x5a);
  const total = payload.length;
  /* The slow server streams in chunks so the probe can photograph a transfer
   * in flight: speed, ETA and the segment count only exist mid-download. */
  const stream = function (res, buf) {
    let at = 0;
    const tick = function () {
      if (at >= buf.length) { res.end(); return; }
      const end = Math.min(at + 64 * 1024, buf.length);
      res.write(buf.subarray(at, end));
      at = end;
      setTimeout(tick, 200);
    };
    tick();
  };
  const srv = http.createServer(function (req, res) {
    /* A HEAD reply must carry its headers and stop: streaming a body for it
     * leaves the client waiting for headers that never flush. */
    if (req.method === 'HEAD') {
      res.writeHead(200, {
        'accept-ranges': 'bytes',
        'content-type': 'application/octet-stream',
        'content-length': total
      });
      res.end();
      return;
    }
    const range = req.headers.range;
    res.setHeader('accept-ranges', 'bytes');
    res.setHeader('content-type', 'application/octet-stream');
    if (range) {
      const m = /bytes=(\d+)-(\d*)/.exec(range);
      const start = Number(m[1]);
      const end = m[2] ? Math.min(Number(m[2]), total - 1) : total - 1;
      res.writeHead(206, {
        'content-range': 'bytes ' + start + '-' + end + '/' + total,
        'content-length': end - start + 1
      });
      if (slow) { stream(res, payload.subarray(start, end + 1)); }
      else { res.end(payload.subarray(start, end + 1)); }
      return;
    }
    res.writeHead(200, { 'content-length': total });
    if (slow) { stream(res, payload); }
    else { res.end(payload); }
  });
  probeExpected = {
    size: total,
    sha: require('node:crypto').createHash('sha256').update(payload).digest('hex')
  };
  srv.listen(0, '127.0.0.1', function () {
    cb(srv, 'http://127.0.0.1:' + srv.address().port + '/probe.bin');
  });
}

function probeDownload(url, done) {
  const js = '(function(){' +
    /* a leftover item from an earlier run would be the one the probe reads */
    'var st=window.__InfinityShell.downloads.state;(st.items||[]).slice().forEach(function(i){window.__InfinityShell.downloads.command("remove",{id:i.id});});' +
    'var b=document.getElementById("btn-downloads");if(b)b.click();' +
    'var i=document.getElementById("dlUrl");if(i)i.value=' + JSON.stringify(url) + ';' +
    'var a=document.getElementById("dlAdd");if(a)a.click();' +
    'return true;})()';
  win.webContents.executeJavaScript(js).catch(function () { });
  /* The engine splits on its own schedule, so the interesting numbers only
   * exist once the queue item is finished: how many chunks it used and whether
   * the bytes on disk are the bytes the server sent. */
  const readState = function () {
    return win.webContents.executeJavaScript(
      '(function(){var st=window.__InfinityShell.downloads.state;' +
      'var list=(st.items||[]);' +
      'return {open:(document.getElementById("dlpanel")||{}).hidden===false,' +
      'items:document.querySelectorAll(".dl-item").length,' +
      'text:((document.getElementById("dlList")||{}).innerText||"").slice(0,200),' +
      'dir:((document.getElementById("dlDir")||{}).textContent||""),' +
      'badge:((document.getElementById("dlBadge")||{}).textContent||""),' +
      'statuses:list.map(function(i){return i.status;}),' +
      'received:list.map(function(i){return i.received;}),' +
      'segments:list.map(function(i){return i.segments?i.segments.length:0;}),' +
      'connections:list.map(function(i){return i.connections||0;}),' +
      'parts:list.map(function(i){return i.parts||0;}),' +
      'names:list.map(function(i){return i.name;})};})()'
    );
  };
  const settle = function (tries) {
    readState().then(function (state) {
      const st = (state.statuses || [])[0];
      if ((st === 'done' || st === 'error' || st === 'failed') || tries <= 0) {
        try {
          const fsx = require('node:fs');
          const crypto = require('node:crypto');
          const name = (state.names || [])[0] || 'probe.bin';
          const target = path.join(app.getPath('downloads'), 'InfinityViewer', name);
          state.file = target;
          if (fsx.existsSync(target)) {
            const buf = fsx.readFileSync(target);
            state.onDisk = buf.length;
            state.sha = crypto.createHash('sha256').update(buf).digest('hex');
          } else { state.onDisk = -1; state.sha = ''; }
          state.expected = probeExpected;
          state.shaMatches = !!(probeExpected && state.sha === probeExpected.sha);
        } catch (err) { state.onDisk = -2; }
        done(state);
        return;
      }
      setTimeout(function () { settle(tries - 1); }, 500);
    }).catch(function (e) { done({ error: String(e && e.message) }); });
  };
  setTimeout(function () { settle(120); }, 2000);
}

async function boot() {
  const base = prefixFromName();
  const wantsAdmin = process.argv.some(function (a) { return a === '--admin'; });
  const prefix = wantsAdmin ? (ADMIN_OF[base] || base) : base;
  const meta = APPS[base] || APPS.inc;

  const server = findServer(prefix);
  if (!server) {
    showFatal(meta, '找不到同目录下的 ' + prefix + '_cli.exe，无法启动界面服务。');
    return;
  }

  /* The preferred port, or the next free one if something already holds it.
   * The chosen port is passed through so the window knows where to look. */
  const port = await pickPort(meta.port);

  /* --serve-ui asks the program for its interface and nothing else. */
  serverProc = spawn(server, ['--serve-ui', '--port=' + port], {
    stdio: ['ignore', 'pipe', 'pipe'],
    windowsHide: true
  });
  const proc = serverProc;
  serverProc.stdout.on('data', function () { });
  serverProc.stderr.on('data', function () { });
  serverProc.on('exit', function () { if (serverProc === proc) serverProc = null; });

  const up = await waitForPort(port, 30000, function () { return serverProc === proc; });
  if (!up) {
    shutdown();
    showFatal(meta, '界面服务未能在 30 秒内就绪（端口 ' + port + '）。');
    return;
  }

  appPort = port;
  serveChrome();
  /* ?render=iframe tells the chrome to embed the application in a frame
   * instead of asking a native host to position a content region. */
  /* fallback= is only the first-launch page: passing url= would set the
   * page's "explicit target" flag and silently disable session restore, which
   * would make the restore setting and the exit dialog's promise false. It is
   * not named home=: that parameter already means the user's configured home
   * page, and reusing it would overwrite the setting on every launch. */
  shellUrl = CHROME_ORIGIN + 'index.html?render=iframe&fallback=' +
    encodeURIComponent('http://127.0.0.1:' + port + '/');
  /* A probe may need the chrome in a particular state (the downloads panel
   * open, for instance) without any host support of its own. */
  if (process.env.INFINITY_SHELL_PROBE_QUERY) {
    shellUrl += '&' + String(process.env.INFINITY_SHELL_PROBE_QUERY).replace(/^[&?]/, '');
  }
  ipcMain.on('shell:frame', function (_e, frame) { shellFrame(frame); });
  watchDownloads();
  downloadManager();

  Menu.setApplicationMenu(null);
  win = new BrowserWindow(windowOptions(meta));
  guardWindow(win, port);
  win.loadURL(shellUrl);
  win.on('closed', function () { win = null; shutdown(); });
  /* INFINITY_SHELL_PROBE=1 prints what the display actually looks like and
   * exits, so a packaging check can prove the window renders at the monitor's
   * native scale (a 150% desktop must report devicePixelRatio 1.5) instead of
   * being bitmap-stretched. */
  if (process.env.INFINITY_SHELL_PROBE) {
    win.webContents.once('did-finish-load', function () {
      /* The shipped window boots on the local Infinity Cloud page, so the new
       * tab page is only ever one click away. INFINITY_SHELL_PROBE_NTP opens
       * it before the snapshot, otherwise the footer can never be verified
       * end to end (the snapshot would report an empty .ntp set). */
      const probeNtp = process.env.INFINITY_SHELL_PROBE_NTP ? '1' : '0';
      /* The menu prints accelerators, so the probe can press them: a printed
       * shortcut that no branch handles is a promise the chrome breaks. */
      const probeKeys = process.env.INFINITY_SHELL_PROBE_KEYS ? '1' : '0';
      /* History is the one internal page that can only be believed if a real
       * visit shows up in it: the store is written on navigation, so opening the
       * page and counting rows proves the wiring end to end. */
      const probeHist = process.env.INFINITY_SHELL_PROBE_HISTORY ? '1' : '0';
      /* The About dialog is the page's own self-description; reading it from a
       * real window is the only way to catch a stale path or version. */
      const probeAbout = process.env.INFINITY_SHELL_PROBE_ABOUT ? '1' : '0';
      /* The exit dialog promises a restore; that promise is only true while the
       * setting is on, so the probe turns it off and reads what it says. */
      const probeExit = process.env.INFINITY_SHELL_PROBE_EXIT ? '1' : '0';
      /* Every internal page (about:history / favorites / collections / profile /
       * extensions) has a renderer, but only history was ever opened by a probe.
       * A page that navigates to a blank view is a menu entry that goes nowhere,
       * so this sweep opens each one and reads what actually rendered. */
      const probePages = process.env.INFINITY_SHELL_PROBE_PAGES ? '1' : '0';
      /* Restore is a promise about the *next* launch, so it takes two runs:
       * one that saves a session with a real tab, one that starts again and
       * reports what came back. */
      const probeSessionSave = process.env.INFINITY_SHELL_PROBE_SESSION_SAVE ? '1' : '0';
      const probeSessionRead = process.env.INFINITY_SHELL_PROBE_SESSION_READ ? '1' : '0';
      win.webContents.executeJavaScript(
        /* The inventory comes back over the bridge, so the snapshot waits for
         * it instead of racing the host and reporting an empty object. */
        '(async function(){await new Promise(function(r){setTimeout(r,1500);});' +
        /* Keys first, then the new-tab page: Ctrl+H navigates the active tab,
         * and doing that after opening the NTP would leave no .ntp to read. */
        'function _q(s){var n=document.querySelector(s);return n?n:{};}' +
        'var keyProbe={};' +
        'if ("' + probeKeys + '" === "1") {' +
        'var fire=function(k,ctrl){document.dispatchEvent(new KeyboardEvent("keydown",' +
        '{key:k,ctrlKey:!!ctrl,bubbles:true,cancelable:true}));};' +
        'var dlp=function(){return (document.getElementById("dlpanel")||{}).hidden===false;};' +
        'var activeKind=function(){var st=window.__InfinityShell.state,act=null;' +
        'for(var i=0;i<st.tabs.length;i++){if(st.tabs[i].id===st.activeTab){act=st.tabs[i];}}' +
        'return act?act.kind:"";};' +
        'fire("j",true);await new Promise(function(r){setTimeout(r,180);});' +
        'keyProbe.ctrlJOpens=dlp();' +
        'fire("j",true);await new Promise(function(r){setTimeout(r,180);});' +
        'keyProbe.ctrlJCloses=!dlp();' +
        'fire("h",true);await new Promise(function(r){setTimeout(r,250);});' +
        'keyProbe.ctrlHKind=activeKind();' +
        'keyProbe.ctrlHHistory=keyProbe.ctrlHKind==="history";' +
        '}' +
        'if ("' + probeNtp + '" === "1" && window.__InfinityShell && window.__InfinityShell.open) {' +
        'try{window.__InfinityShell.open("about:home","newTab");}catch(e){}' +
        'await new Promise(function(r){setTimeout(r,600);});}' +
        'var histProbe={};' +
        'if ("' + probeHist + '" === "1" && window.__InfinityShell && window.__InfinityShell.open) {' +
        'try{window.__InfinityShell.open("about:history","newTab");}catch(e){}' +
        'await new Promise(function(r){setTimeout(r,700);});' +
        'histProbe.rows=document.querySelectorAll(".internal-row").length;' +
        'histProbe.count=((document.querySelector(".internal-count")||{}).textContent||"");' +
        'histProbe.empty=!!document.querySelector(".internal-empty");' +
        '}' +
        'var aboutProbe={};' +
        'if ("' + probeAbout + '" === "1") {' +
        'try{var ab=document.querySelector("[data-action=\\"about\\"]");if(ab){ab.click();}}catch(e){}' +
        'await new Promise(function(r){setTimeout(r,300);});' +
        'aboutProbe.version=(_q("#aboutVersion").textContent||"");' +
        'aboutProbe.host=(_q("#aboutHost").textContent||"");' +
        'aboutProbe.hostTitle=(_q("#aboutHost").title||"");' +
        'aboutProbe.apps=(_q("#aboutApps").textContent||"");' +
        'aboutProbe.shell=(_q("#dialog-about [data-i18n=\\"about.shellValue\\"]").textContent||"");' +
        'aboutProbe.visible=(_q("#dialog-about").hidden===false);' +
        '}' +
        'var pagesProbe={pages:[]};' +
        'if ("' + probePages + '" === "1" && window.__InfinityShell && window.__InfinityShell.open) {' +
        'var want=[["about:history","history"],["about:favorites","favorites"],["about:collections","collections"],["about:profile","profile"],["about:extensions","extensions"]];' +
        'for (var pi=0;pi<want.length;pi++){' +
        'var ptb=null;try{ptb=window.__InfinityShell.open(want[pi][0],"newTab");}catch(e){}' +
        'await new Promise(function(r){setTimeout(r,400);});' +
        'var v=document.querySelector(".view:not([hidden])")||{};' +
        'var head=v.querySelector?v.querySelector(".internal-head h1"):null;' +
        'pagesProbe.pages.push({url:want[pi][0],want:want[pi][1],' +
        'kind:(function(){var st=window.__InfinityShell.state,act=null;' +
        'for(var ti=0;ti<st.tabs.length;ti++){if(st.tabs[ti].id===st.activeTab){act=st.tabs[ti];}}' +
        'return act?act.kind:"";})(),' +
        'internal:v.querySelectorAll?v.querySelectorAll(".internal").length:0,' +
        'rows:v.querySelectorAll?v.querySelectorAll(".internal-row").length:0,' +
        'title:head?(head.textContent||""):"",' +
        'views:document.querySelectorAll(".view:not([hidden])").length});' +
        'try{window.__InfinityShell.close(ptb&&ptb.id);}catch(e){}' +
        'await new Promise(function(r){setTimeout(r,200);});' +
        '}}' +
        'var exitProbe={};' +
        'if ("' + probeExit + '" === "1") {' +
        'exitProbe.sidebarOff=document.querySelectorAll(".sb-app.off").length;' +
        'try{window.__InfinityShell.settings.restoreSession=false;}catch(e){}' +
        'try{var exb=document.querySelector("#cap-close");if(exb){exb.click();}}catch(e){}' +
        'await new Promise(function(r){setTimeout(r,250);});' +
        'exitProbe.visible=(_q("#dialog-exit").hidden===false);' +
        'exitProbe.body=(_q("#exitBody").textContent||"");' +
        /* The same sentence must exist in the other locale, or an English user
           reads the raw key "exit.bodyNoRestore" instead of a sentence. */
        'try{window.__InfinityShell.setLocale("en-US");}catch(e){}' +
        'try{var exb2=document.querySelector("#cap-close");if(exb2){exb2.click();}}catch(e){}' +
        'await new Promise(function(r){setTimeout(r,250);});' +
        'exitProbe.bodyEn=(_q("#exitBody").textContent||"");' +
        'exitProbe.localeEn=(document.documentElement.lang||"");' +
        'try{window.__InfinityShell.setLocale("zh-CN");}catch(e){}' +
        'try{var cx=document.querySelector("#dialog-exit [data-close-dialog]");if(cx){cx.click();}}catch(e){}' +
        'try{window.__InfinityShell.settings.restoreSession=true;window.__InfinityShell.saveSettings();}catch(e){}' +
        '}' +
        'var sessionProbe={};' +
        'if ("' + probeSessionSave + '" === "1" && window.__InfinityShell && window.__InfinityShell.session) {' +
        'try{window.__InfinityShell.open("about:history","newTab");}catch(e){}' +
        'await new Promise(function(r){setTimeout(r,400);});' +
        'try{window.__InfinityShell.session.save("probe");}catch(e){sessionProbe.error=String(e);}' +
        'sessionProbe.saved=true;' +
        'sessionProbe.tabs=window.__InfinityShell.state.tabs.map(function(t){return t.kind+" "+t.url;});' +
        '}' +
        'if ("' + probeSessionRead + '" === "1" && window.__InfinityShell) {' +
        'sessionProbe.tabs=window.__InfinityShell.state.tabs.map(function(t){return t.kind+" "+t.url;});' +
        'sessionProbe.restored=window.__InfinityShell.state.tabs.length;' +
        'sessionProbe.stored=!!window.__InfinityShell.session.read();' +
        'sessionProbe.restoreSetting=!!window.__InfinityShell.settings.restoreSession;' +
        'sessionProbe.home=((function(){try{return new URLSearchParams(location.search).get("fallback")||"";}catch(e){return "";}})());' +
        'sessionProbe.localRaw=(function(){try{return (localStorage.getItem(window.__InfinityShell.session.key)||"").slice(0,600);}catch(e){return "";}})();' +
        '}' +
        'return ' +
        '({dpr:window.devicePixelRatio,cssW:window.innerWidth,cssH:window.innerHeight,' +
        'screenW:screen.width,screenH:screen.height,availH:screen.availHeight,' +
        'title:document.title,origin:location.origin,' +
        'lsKeys:Object.keys(localStorage).sort().join(","),' +
        'hasSession:!!localStorage.getItem("infinity-shell-session"),' +
        'tabCount:document.querySelectorAll(".tab").length,' +
        'apps:(window.__InfinityShell&&window.__InfinityShell.state.apps)||{},' +
          'audioElements:document.querySelectorAll("audio").length,' +
        'frameSrc:(document.querySelector("iframe")||{}).src||"",' +
        'dlOpen:(document.getElementById("dlpanel")||{}).hidden===false,' +
        'dlItems:document.querySelectorAll(".dl-item").length,' +
        'dlText:((document.getElementById("dlList")||{}).innerText||"").slice(0,160),' +
        'dlBadge:((document.getElementById("dlBadge")||{}).textContent||""),' +
        /* The chrome has to tell the truth about itself: the menu prints its
         * version, the host pill prints a translated state, and the new-tab
         * footer used to call the shipped build a demo. */
        'menuVersion:((document.getElementById("menuVersion")||{}).textContent||""),' +
         'homeSetting:((window.__InfinityShell&&window.__InfinityShell.settings&&window.__InfinityShell.settings.home)||""),' +
         'hostPill:((document.getElementById("menuHostPill")||{}).textContent||""),' +
        'ntpFooter:[].map.call(document.querySelectorAll(".ntp-foot-text"),function(e){return e.textContent;}).join("|"),' +
        'ntpNodes:document.querySelectorAll(".ntp").length,' +
        'ntpFootNodes:document.querySelectorAll(".ntp-foot").length,' +
        'viewClasses:[].map.call(document.querySelectorAll("#views > *"),function(e){return e.className;}).join("|"),' +
        'keyProbe:keyProbe,' +
        'histProbe:histProbe,' +
        'aboutProbe:aboutProbe,' +
        'pagesProbe:pagesProbe,' +
        'sessionProbe:sessionProbe,' +
        'exitProbe:exitProbe,' +
        'bodyText:(document.body.innerText||"").slice(0,80)});})()'
      ).catch(function (err) {
        /* A probe that throws must still end: a hung hidden window is worse
         * than a failed assertion, and the caller only sees a timeout. */
        try {
          fs.writeFileSync((process.env.INFINITY_SHELL_PROBE_FILE || 'probe.err') + '.err',
            String((err && err.stack) || err), 'utf8');
        } catch (_) {}
        shutdown(); app.quit();
        return null;
      }).then(function (info) {
        if (!info) { return; }
        info.scaleFactor = screen.getPrimaryDisplay().scaleFactor;
        info.userData = app.getPath('userData');
        info.sessionFile = sessionFile();
        info.bounds = win.getBounds();
        info.contentSize = win.getContentSize();
        /* A GUI process on Windows has no console to print to, so the probe
         * lands in a file; the caller names it, and the default sits in temp. */
        const probeFile = process.env.INFINITY_SHELL_PROBE_FILE ||
          path.join(require('node:os').tmpdir(), 'infinity-shell-probe.json');
        const writeProbe = function () {
          fs.writeFileSync(probeFile, JSON.stringify(info, null, 2), 'utf8');
        };
        writeProbe();

        /* A screen grab proves what the window looks like; a rect grab of the
         * desktop proves only which window happened to be on top, so the page
         * is captured from inside the renderer. did-finish-load is not the
         * same moment as first paint: capturing here returns an empty image,
         * so the grab waits for a frame and retries rather than writing a
         * zero-byte file. */
        const finishProbe = function () {
          const png = process.env.INFINITY_SHELL_PROBE_PNG;
          if (!png) { shutdown(); app.quit(); return; }
          let attempt = 0;
          const grab = function () {
            attempt++;
            win.webContents.capturePage().then(function (image) {
              const buf = image.toPNG();
              if (buf.length > 0 || attempt >= 12) {
                fs.writeFileSync(png, buf);
                shutdown();
                app.quit();
                return;
              }
              setTimeout(grab, 400);
            }).catch(function () {
              if (attempt >= 12) { shutdown(); app.quit(); return; }
              setTimeout(grab, 400);
            });
          };
          /* A page that has just brought up its own HTTP server can paint a
           * little later than the load event; the grab waits and retries. */
          /* No win.show(): a probe window stays off the user's screen. */
          setTimeout(grab, 1500);
        };

        /* The title-bar buttons go through the real bridge - page, preload,
         * ipc, main, window - so this proves the wiring instead of assuming
         * it. The states are recorded after each command. */
        /* The download probe drives the real toolbar, so it also proves the
         * panel is wired to the host rather than only present in the markup. */
        if (process.env.INFINITY_SHELL_PROBE_SHORTCUTS) {
          probeShortcuts(function (state) {
            info.shortcutsProbe = state;
            writeProbe();
            finishProbe();
          });
          return;
        }

        if (process.env.INFINITY_SHELL_PROBE_READER) {
          probeReader(function (state) {
            info.reader = state;
            writeProbe();
            finishProbe();
          });
          return;
        }

        if (process.env.INFINITY_SHELL_PROBE_PARTS) {
          probeParts(function (state) {
            info.partsProbe = state;
            writeProbe();
            finishProbe();
          });
          return;
        }

        if (process.env.INFINITY_SHELL_PROBE_SEARCH) {
          probeSearch(function (state) {
            info.searchProbe = state;
            writeProbe();
            finishProbe();
          });
          return;
        }

        if (process.env.INFINITY_SHELL_PROBE_SETTINGS) {
          probeSettings(function (state) {
            info.settingsProbe = state;
            writeProbe();
            finishProbe();
          });
          return;
        }

        if (process.env.INFINITY_SHELL_PROBE_TOOLBAR) {
          probeToolbar(function (state) {
            info.toolbar = state;
            writeProbe();
            finishProbe();
          });
          return;
        }

        if (process.env.INFINITY_SHELL_PROBE_LIB) {
          probeLibrary(function (state) {
            info.library = state;
            writeProbe();
            finishProbe();
          });
          return;
        }

        if (process.env.INFINITY_SHELL_PROBE_APPS) {
          probeApps(function (state) {
            info.apps = state;
            writeProbe();
            finishProbe();
          });
          return;
        }

        /* The devtools probe only closes, never opens: a detached inspector is
         * a real window, and the one rule that never bends is that automation
         * must not put windows on the user's screen. Closing still crosses the
         * whole bridge, so it proves the wiring. */
        if (process.env.INFINITY_SHELL_PROBE_DEVTOOLS) {
          probeDevtools(function (state) {
            info.devtools = state;
            writeProbe();
            finishProbe();
          });
          return;
        }

        if (process.env.INFINITY_SHELL_PROBE_COLLECTIONS) {
          probeCollections(function (state) {
            info.collectionsProbe = state;
            writeProbe();
            finishProbe();
          });
          return;
        }

        if (process.env.INFINITY_SHELL_PROBE_INTERNAL) {
          probeInternal(function (state) {
            info.internal = state;
            writeProbe();
            finishProbe();
          });
          return;
        }

        if (process.env.INFINITY_SHELL_PROBE_GUEST_DL) {
          probeGuestDownload(function (state) {
            info.guestDownload = state;
            writeProbe();
            finishProbe();
          });
          return;
        }

        if (process.env.INFINITY_SHELL_PROBE_WEB) {
          probeWebPage(function (state) {
            info.web = state;
            writeProbe();
            finishProbe();
          });
          return;
        }

        const dlTarget = process.env.INFINITY_SHELL_PROBE_DL;
        if (dlTarget) {
          const startWith = function (url) {
            probeDownload(url, function (state) {
              info.download = state;
              writeProbe();
              finishProbe();
            });
          };
          if (dlTarget === '1' || dlTarget === 'slow') {
            probeDownloadServer(dlTarget === 'slow', function (_srv, url) {
              info.downloadServer = url;
              startWith(url);
            });
          } else {
            startWith(dlTarget);
          }
          return;
        }

        /* The download panel is the one surface where "it reacted" and "it
         * downloaded" look identical; this probe presses the buttons and reads
         * the bytes off disk between presses. */
        if (process.env.INFINITY_SHELL_PROBE_DOWNLOADS) {
          probeDownloads(function (state) {
            info.downloadsProbe = state;
            writeProbe();
            finishProbe();
          });
          return;
        }
        /* The play zone is the one panel whose whole value is in what it stores,
         * so it is read back from localStorage rather than from the DOM. */
        if (process.env.INFINITY_SHELL_PROBE_PLAYZONE) {
          probePlayzone(function (state) {
            info.playzone = state;
            writeProbe();
            finishProbe();
          });
          return;
        }
        /* Reopening a closed tab is a promise the shortcut makes on screen; the
         * probe closes through the strip and reopens through the key and the menu. */
        if (process.env.INFINITY_SHELL_PROBE_REOPEN) {
          probeReopen(function (state) {
            info.reopenProbe = state;
            writeProbe();
            finishProbe();
          });
          return;
        }
        /* The drag/session/reset probe drives the buttons a user actually
         * presses, so it also proves the split parts kept their bindings. */
        if (process.env.INFINITY_SHELL_PROBE_UIACTS) {
          probeUiActions(function (state) {
            info.uiActions = state;
            writeProbe();
            finishProbe();
          });
          return;
        }
        if (process.env.INFINITY_SHELL_PROBE_ACTIONS) {
          probeWindowActions(function (steps) {
            info.windowActions = steps;
            writeProbe();
            finishProbe();
          });
          return;
        }
        finishProbe();
      }).catch(function (e) {
        const errFile = process.env.INFINITY_SHELL_PROBE_FILE ||
          path.join(require('node:os').tmpdir(), 'infinity-shell-probe.json');
        fs.writeFileSync(errFile, JSON.stringify({ error: String(e && e.message) }, null, 2), 'utf8');
        shutdown();
        app.quit();
      });
    });
  }
}

/* Stop the server. Called when the window closes and when the app quits, so
 * a closed window never leaves an orphaned _cli.exe holding a port. */
function shutdown() {
  if (serverProc) { try { serverProc.kill(); } catch (e) { } serverProc = null; }
  for (const k of Object.keys(productProcs)) {
    try { productProcs[k].kill(); } catch (e) { }
    delete productProcs[k];
    delete productUrls[k];
  }
}

/* A probe that asserts stored settings (the home page, the restore flag) has to
 * start from a profile nobody has written to, or it reads leftovers from earlier
 * builds and reports a false failure. */
if (process.env.INFINITY_SHELL_PROBE_PROFILE) {
  const dir = String(process.env.INFINITY_SHELL_PROBE_PROFILE);
  try { require('fs').mkdirSync(dir, { recursive: true }); } catch (e) { /* ignore */ }
  app.setPath('userData', dir);
}

app.on('window-all-closed', function () { shutdown(); app.quit(); });
app.on('before-quit', shutdown);
app.whenReady().then(boot);
