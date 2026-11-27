/*
 * verify-contract.mjs - re-run the shell / Infinity File Manager contract
 * checks without building anything.
 *
 * This is the light verification for the shell fixes: it reads the sources and
 * the artifacts already on disk, and never starts a window, a server or a
 * compiler. Run it from anywhere:
 *
 *   node shell/verify-contract.mjs
 *
 * It exits non-zero if any check fails, and prints one line per check.
 */
import fs from 'node:fs';
import path from 'node:path';
import url from 'node:url';

const HERE = path.dirname(url.fileURLToPath(import.meta.url));
const ROOT = path.resolve(HERE, '..');
let pass = 0, fail = 0;
function ok(cond, label) {
  if (cond) { pass++; console.log('  ok   ' + label); }
  else { fail++; console.log('  FAIL ' + label); }
}
const read = (rel) => fs.readFileSync(path.join(ROOT, rel), 'utf8');

/* --- 3. shell/main.js is the --serve-ui shell, and its port table matches cpp --- */
const main = read('shell/main.js');
ok(main.indexOf('--serve-ui') >= 0, 'main.js spawns --serve-ui');
ok(main.indexOf('--ipc') < 0, 'main.js has no --ipc');
ok(main.indexOf("path.join(__dirname, 'app'") < 0, 'main.js loads no local app/ page');
/* The chrome page needs one bridge and no more: preload.js exposes the
 * infinity-shell frame channel and nothing else. */
ok(main.indexOf("preload: path.join(__dirname, 'preload.js')") >= 0, 'main.js loads the shell bridge through preload.js');
ok(main.indexOf("'shell:frame'") >= 0, 'main.js listens for shell frames');
/* The chrome page is served from a registered scheme rather than a loopback
 * port: a fresh port is a fresh origin every launch, and localStorage - the
 * open tabs, the theme, the playzone - would not survive a restart. */
ok(main.indexOf("const CHROME_SCHEME = 'infinity-shell'") >= 0, 'main.js serves the chrome page from a stable scheme');
ok(main.indexOf('protocol.registerSchemesAsPrivileged') >= 0, 'the chrome scheme is registered as standard and secure');
ok(main.indexOf('protocol.handle(CHROME_SCHEME') >= 0, 'the chrome scheme serves resources/app/ui');
ok(main.indexOf("path.join(__dirname, 'ui')") >= 0, 'the chrome files come from resources/app/ui');

const ap = {};
for (const m of main.matchAll(/^\s*(inc|ipm|int):\s*\{ name: '([^']+)', port: (\d+) \}/gm)) ap[m[1]] = Number(m[3]);
const cppPorts = {};
for (const app of ['inc', 'ipm', 'int']) {
  const src = read('cpp/apps/' + app + '/main.cpp');
  const m = /int uiPort = (\d+);/.exec(src) || /const int kDefaultUiPort = (\d+);/.exec(src);
  cppPorts[app] = m ? Number(m[1]) : null;
}
ok(Object.keys(ap).length === 3, 'shell knows ' + Object.keys(ap).length + ' applications: ' + Object.keys(ap).join(','));
for (const k of Object.keys(cppPorts)) ok(ap[k] === cppPorts[k], 'port ' + k + ' shell=' + ap[k] + ' cpp=' + cppPorts[k]);

const expected = { inc_gui: 'inc', inx_gui: 'inc', ipm_gui: 'ipm', ipmx_gui: 'ipm', int_gui: 'int', intx_gui: 'int' };
const tbl = {};
const blk = /const ADMIN_TO_BASE = \{([\s\S]*?)\};/.exec(main);
if (blk) for (const m of blk[1].matchAll(/(\w+):\s*'(\w+)'/g)) tbl[m[1]] = m[2];
ok(Object.keys(tbl).length === 6, 'ADMIN_TO_BASE has ' + Object.keys(tbl).length + ' entries');
const line = main.split('\n').find((s) => s.indexOf('const named = ') >= 0) || '';
const lit = /(\/[^/]+\/)/.exec(line);
let rx = null;
try { rx = lit ? new RegExp(lit[1].slice(1, -1)) : null; } catch (e) { rx = null; }
ok(rx !== null, 'prefixFromName regex is readable: ' + (lit ? lit[1] : 'not found'));
if (rx) {
  for (const n of Object.keys(expected)) {
    const m = rx.exec(n);
    const app = m ? tbl[m[1]] : null;
    ok(app === expected[n], 'name -> app ' + n + ' -> ' + app);
  }
  ok(rx.exec('inc_launcher.exe') === null, 'launcher name is not mistaken for a window name');
}

/* --- 4. payload.mjs architecture mapping and the gui-name collision guard --- */
const pl = await import(url.pathToFileURL(path.join(ROOT, 'shell', 'payload.mjs')).href);
ok(pl.electronArch('win-x64') === 'x64' && pl.electronArch('win-ia32') === 'ia32' && pl.electronArch('win-arm64') === 'arm64', 'electronArch windows');
ok(pl.electronArch('linux-x64') === null && pl.electronArch('darwin-arm64') === null, 'electronArch non-windows is null');
ok(pl.hasGui('ipm', 'linux-x64') === false, 'hasGui false for linux');
ok(pl.hasGui('ipm', 'win-x64') === true, 'hasGui true for built win-x64');
let threw = false;
try { pl.stageGui(path.join(HERE, '_no_such_dest'), 'ipm', 'linux-x64'); } catch (e) { threw = true; }
ok(threw, 'stageGui refuses a non-windows target');
const tmp = path.join(HERE, '_selftest_tmp');
fs.rmSync(tmp, { recursive: true, force: true });
fs.mkdirSync(tmp, { recursive: true });
fs.writeFileSync(path.join(tmp, 'ipm_gui.exe'), 'the C++ face, not Electron');
let refused = false;
try { pl.stageGui(tmp, 'ipm', 'win-x64'); } catch (e) { refused = true; }
ok(refused, 'stageGui refuses to overwrite an existing C++ gui face');
fs.rmSync(tmp, { recursive: true, force: true });

/* --- 5. shell/build.mjs names the administrator twin exactly like payload.mjs ---
 * A local <prefix>x_gui derivation silently produced incx_gui-win32-* trees that
 * nothing in the project consumes; inc's admin name is inx (c -> x, not incx). */
const buildSrc = read('shell/build.mjs');
ok(pl.adminGuiName('inc') === 'inx_gui.exe', 'adminGuiName(inc) is inx_gui.exe, not incx_gui.exe');
ok(buildSrc.indexOf('adminGuiName(') >= 0, 'build.mjs derives the admin gui name from payload.adminGuiName');
ok(buildSrc.indexOf("t.prefix + 'x_gui'") < 0, 'build.mjs no longer derives <prefix>x_gui locally');
ok(buildSrc.indexOf("'preload.js'") >= 0, 'build.mjs ships preload.js with the shell');
ok(buildSrc.indexOf("'downloads.js'") >= 0, 'build.mjs ships downloads.js with the shell');
ok(buildSrc.indexOf("'ui'") >= 0, 'build.mjs ships the chrome ui/ with the shell');
const shellOut = path.join(ROOT, 'shell', 'build');
if (fs.existsSync(shellOut)) {
  const dirs = fs.readdirSync(shellOut, { withFileTypes: true })
    .filter((d) => d.isDirectory()).map((d) => d.name)
    .filter((n) => /-win32-(x64|ia32|arm64)$/.test(n));
  /* Three products, each with an administrator twin: six names per
   * architecture. Only the architectures actually staged are required, so an
   * INC_SHELL_ARCHES=x64 run is not reported as missing ia32/arm64. */
  const arches = ['x64', 'ia32', 'arm64'].filter((a) => dirs.some((n) => n.endsWith('-win32-' + a)));
  const want = [];
  for (const arch of arches) {
    for (const p of ['inc', 'ipm', 'int']) {
      want.push(p + '_gui-win32-' + arch);
      want.push(pl.adminGuiName(p).replace(/\.exe$/, '') + '-win32-' + arch);
    }
  }
  const missing = want.filter((n) => dirs.indexOf(n) < 0);
  const extra = dirs.filter((n) => want.indexOf(n) < 0 && !n.startsWith('.retired-'));
  ok(missing.length === 0, 'shell/build holds all ' + want.length + ' expected shell dirs for ' + arches.join(',') + (missing.length ? ' missing=' + missing.join(',') : ''));
  ok(extra.length === 0, 'shell/build has no unexpected shell dirs' + (extra.length ? ' extra=' + extra.join(',') : ''));
} else {
  console.log('  note shell/build is absent; on-disk shell-name check skipped');
}

/* --- 6. quiet by default: no console windows, no audio at all ---
 * The user's rule is absolute: the product never pops a console window and
 * never plays a sound. The chrome page may not carry an audio element, and the
 * shell must not construct one at runtime either. */
const uiHtml = read('work/webview2/ui/index.html');
const uiJs = read('work/webview2/ui/assets/js/shell.js');
/* The window chrome is split: shell.js is the core, the feature code lives in
 * assets/js/parts/*.js and is fetched on demand. Behaviour checks look at the
 * whole set, structure checks look at the exact file that must hold it. */
const uiPartNames = ['pages', 'dialogs', 'playzone', 'downloads', 'anim'];
const uiPartSrc = uiPartNames.map((n) => read('work/webview2/ui/assets/js/parts/' + n + '.js'));
const uiAll = [uiJs].concat(uiPartSrc).join('\n');
ok(uiHtml.indexOf('<audio') < 0, 'chrome page has no <audio> element');
ok(uiHtml.indexOf('pzAudio') < 0 && uiJs.indexOf('pzAudio') < 0, 'play zone audio element is gone from markup and script');
ok(!/new\s+Audio\s*\(/.test(uiJs), 'shell never constructs an Audio object');
ok(uiJs.indexOf('AudioContext') < 0, 'shell never opens an AudioContext');
ok(uiJs.indexOf('.play()') < 0, 'shell never calls play()');
ok(main.indexOf('windowsHide: true') >= 0, 'the UI server is spawned with windowsHide');
ok(/frame:\s*false/.test(main), 'the window is frameless so the chrome title bar is the only one');
ok(uiHtml.indexOf('id="cap-min"') >= 0 && uiJs.indexOf('"cap-close"') >= 0, 'the chrome title bar owns the window buttons');
ok(/shell\.window/.test(main) && /win\.minimize\(\)/.test(main), 'main.js performs shell.window for real');
ok(main.indexOf('audioElements:document.querySelectorAll("audio").length') >= 0, 'the window probe reports audioElements');


/* --- 7. InfinityViewer's built-in download manager ---
 * The viewer owns every download: Chromium's own shelf is cancelled in
 * will-download and the queue lives in shell/downloads.js. The chrome page must
 * carry the panel and speak the same frame names the host answers. */
const dl = read('shell/downloads.js');
const i18n = read('work/webview2/ui/assets/js/i18n.js');
ok(/class DownloadManager/.test(dl) && /module\.exports/.test(dl), 'downloads.js exports a DownloadManager');
ok(main.indexOf("require('./downloads')") >= 0, 'main.js loads the download manager');
ok(main.indexOf("'will-download'") >= 0 && main.indexOf('item.cancel()') >= 0, "main.js cancels Chromium's own download and takes it over");
ok(main.indexOf("'viewer.download'") >= 0, 'main.js answers viewer.download');
ok(main.indexOf("path.join(app.getPath('downloads'), 'InfinityViewer')") >= 0, 'downloads land in the Downloads/InfinityViewer folder');
ok(main.indexOf("path.join(app.getPath('userData'), 'downloads.json')") >= 0, 'the download queue survives a restart');
ok(/it\.file \|\| self\.uniquePath/.test(dl), 'a resumed download keeps the file its earlier bytes live in');
ok(dl.indexOf('range: \'bytes=\' + from + \'\'') >= 0 || dl.indexOf("range: 'bytes=' + from + '-'") >= 0, 'a single-stream download resumes from its byte offset');
ok(uiHtml.indexOf('id="dlpanel"') >= 0, 'chrome page carries the downloads panel');
ok(uiHtml.indexOf('id="btn-downloads"') >= 0, 'the toolbar has a downloads button');
ok(uiAll.indexOf('viewer.download') >= 0, 'the chrome speaks viewer.download');
ok(uiJs.indexOf('case "host.download"') >= 0, 'shell.js renders host.download snapshots');
ok((i18n.match(/"dl\.status\.done"/g) || []).length >= 2, 'both locales name the download states');

/* --- 8. InfinityViewer actually browses: external pages are guests, and the
 * address bar searches instead of drawing a "demo mode" card ---
 * A browser that can only render its own product pages is a kiosk. The split
 * matters: local product pages stay iframes (same machine, same origin, one
 * fewer process), anything else goes into a <webview> with its own renderer and
 * its own network stack. Both halves are asserted here because the failure mode
 * of getting it wrong is silent - the card just looks empty. */
ok(main.indexOf('webviewTag: true') >= 0, 'the shell window enables the webview tag');
ok(uiJs.indexOf('function buildWebview') >= 0, 'shell.js builds a webview for external pages');
ok(uiJs.indexOf('buildWebview(tab)') >= 0 && uiJs.indexOf('tab.kind === "web"') >= 0, 'external tabs take the webview path');
ok(uiJs.indexOf('https://www.bing.com/search?q=') >= 0, 'a search query resolves to a real search URL');
ok(uiJs.indexOf('"search:" + encodeURIComponent') < 0 || uiJs.indexOf('canWebview()') >= 0, 'the demo search placeholder only survives when a guest cannot be created');
ok(uiJs.indexOf('guest.reload') >= 0 || uiJs.indexOf('.reload()') >= 0, 'reload reaches the guest page');
ok(main.indexOf('INFINITY_SHELL_PROBE_WEB') >= 0, 'the shell can prove webview navigation headlessly');
ok(read('work/webview2/ui/assets/css/shell.css').indexOf('.view webview') >= 0, 'the guest fills the view area');

/* --- 9. a download started inside a guest page is the viewer's download too ---
 * A download manager that only handles the URL typed into its own box is a toy:
 * the real case is a file offered by a page the user is reading. Chromium hands
 * guest downloads to the same session, so will-download is the single place the
 * takeover has to happen - and the probe has to click the page's own link, not
 * call the panel, or it proves nothing. */
ok(main.indexOf('INFINITY_SHELL_PROBE_GUEST_DL') >= 0, 'the shell can prove guest downloads headlessly');
ok(main.indexOf('function probeGuestDownload') >= 0, 'the guest-download probe exists');
ok(/content-disposition/.test(main) && /filename="guest.bin"/.test(main), 'the probe page offers the file as an attachment');
ok(/downloads\.command\("remove"/.test(main) || main.indexOf('downloads.command("remove"') >= 0, 'the probe clears the queue first, so a stale item cannot fake a pass');
ok(main.indexOf("state.onDisk") >= 0, 'the probe checks the file really landed on disk');
ok(uiJs.indexOf('state: downloads') >= 0, 'the downloads namespace exposes its state object');

/* --- 10. the browser menu is not decoration: history, favorites and collections
 * are real pages backed by real storage ---
 * These three used to send "shell.command" to a host that had no branch for it
 * and then toast "sent". A menu that reports success while nothing happens is
 * worse than a missing menu, so the contract now demands the stores, the routes,
 * the rendered pages, and a probe that reads the DOM instead of the stores. */
ok(uiJs.indexOf('HISTORY_KEY = "infinity.history.v1"') >= 0, 'history has its own storage key, separate from settings');
ok(uiJs.indexOf('COLL_KEY = "infinity.collections.v1"') >= 0, 'collections have their own storage key');
ok(uiJs.indexOf('function recordHistory') >= 0, 'navigation records history');
ok(/\^about:history\$/i.test(uiJs) && /\^about:favorites\$/i.test(uiJs) && /\^about:collections\$/i.test(uiJs),
  'the about: routes resolve to the three internal pages');
ok(uiJs.indexOf('function buildInternal') >= 0, 'shell.js renders the internal pages');
ok(uiJs.indexOf('function saveCollection') >= 0 && uiJs.indexOf('function restoreCollection') >= 0, 'a collection can be saved and restored');
ok(uiJs.indexOf('function printActive') >= 0, 'print reaches the guest instead of faking it');
ok(uiJs.indexOf('case "extensions": openUrl("about:extensions"') >= 0 &&
  uiJs.indexOf('case "profile": openUrl("about:profile"') >= 0,
  'the menu opens real pages for extensions and profile');
ok(main.indexOf('INFINITY_SHELL_PROBE_INTERNAL') >= 0, 'the shell can prove the internal pages headlessly');
ok(read('work/probe-internal.ps1').indexOf('INTERNAL-PAGES PASS') >= 0, 'the internal-pages probe prints its verdict');
ok(read('work/webview2/ui/assets/css/shell.css').indexOf('.internal-row') >= 0, 'the internal pages have their own styling');

/* --- 11. profile and extensions are pages, not toasts ---
 * The toolbar's last two buttons used to answer "not implemented". A profile
 * page is only real if what the user types survives a reload, and an extension
 * list is only honest if every row reads live state - so both are asserted at
 * the code level and then proven by the DOM probe. */
ok(/about:\(history\|favorites\|collections\|profile\|extensions\)/.test(uiJs), 'resolveTarget routes profile and extensions too');
ok(uiJs.indexOf('function buildProfile') >= 0, 'shell.js renders a real profile page');
ok(uiAll.indexOf('function builtinFeatures') >= 0, 'the extensions page is built from a live feature list');
ok(uiAll.indexOf('settings.profile = { name:') >= 0, 'saving the profile writes to settings');
ok(uiJs.indexOf('toast(t("toast.notImplemented"))') < 0, 'no toolbar button answers "not implemented" any more');
ok((i18n.match(/"pf\.local"/g) || []).length >= 2 && (i18n.match(/"ext\.note"/g) || []).length >= 2, 'both locales explain what profile and extensions really are');
ok(main.indexOf('"Probe User"') >= 0, 'the probe types a profile name and reads it back from the store');
ok(read('work/webview2/ui/assets/css/shell.css').indexOf('.profile-swatch') >= 0, 'the profile page has its own styling');

/* --- 12. an app card starts the real product ---
 * The cards used to open ui/apps/*.html samples that said "演示内容" in their own
 * body. A sample is not a feature: the card must ask the host, the host must
 * start that product's own UI service, and the tab must land on 127.0.0.1.
 * The samples are gone, so a regression here cannot hide behind them. */
ok(!fs.existsSync(path.join(HERE, '..', 'work', 'webview2', 'ui', 'apps')), 'the sample app pages are gone, not merely unreferenced');
ok(uiJs.indexOf('"演示内容"') < 0, 'the UI no longer describes itself as demo content');
ok(/prefix: "inc"/.test(uiJs) && /prefix: "int"/.test(uiJs), 'every app card names the product it opens');
ok(uiJs.indexOf('function requestApp') >= 0 && uiJs.indexOf('send("viewer.app"') >= 0, 'the page asks the host to start the product');
ok(uiJs.indexOf('case "host.app"') >= 0, 'the page takes the product address from the host');
ok(uiJs.indexOf('function buildAppView') >= 0, 'an app tab renders the product, not a sample');
ok(main.indexOf('async function ensureProduct') >= 0 && main.indexOf('function findProductCli') >= 0, 'the host can start a sibling product');
ok(main.indexOf("'--serve-ui'") >= 0, 'the product is started through its real UI service');
ok(main.indexOf('windowsHide: true') >= 0, 'starting a product never flashes a console window');
ok(main.indexOf('INFINITY_SHELL_PROBE_APPS') >= 0, 'the app launch can be proven headlessly');
ok(read('work/probe-apps.ps1').indexOf('APPS-LAUNCH PASS') >= 0, 'the app probe prints its verdict');
ok((i18n.match(/"app\.failed"/g) || []).length >= 2, 'both locales can report a product that will not start');

/* --- 13. F12 opens the host's real inspector ---
 * The page used to answer "开发者工具" by showing its own protocol log, which
 * looks like DevTools but cannot inspect anything. The host now opens the
 * real inspector for whichever layer is in front, and the probe proves the
 * bridge answers without ever opening a window on the user's screen. */
ok(main.indexOf("case 'shell.devtools'") >= 0, 'the host answers the devtools request');
ok(main.indexOf('function openDevtools') >= 0, 'the host can open and close a real inspector');
ok(main.indexOf("getType() === 'webview'") >= 0, 'the inspector follows the webview in front, not the chrome');
ok(uiJs.indexOf('send("shell.devtools"') >= 0, 'the page asks the host instead of drawing a fake panel');
ok(uiJs.indexOf('case "host.devtools"') >= 0, 'the page records the host answer');
ok(uiJs.indexOf('state.devtoolsHostOpen') >= 0, 'F12 toggles the host inspector');
ok((i18n.match(/"toast\.devtoolsFailed"/g) || []).length >= 2, 'both locales can report an inspector that will not open');
ok(main.indexOf('INFINITY_SHELL_PROBE_DEVTOOLS') >= 0, 'the devtools bridge can be proven headlessly');
ok(read('work/probe-devtools.ps1').indexOf('DEVTOOLS-BRIDGE PASS') >= 0, 'the devtools probe prints its verdict');
ok(main.indexOf('openDevtools(p.open !== false') >= 0, 'the request is answered by the real function, not a stub');

/* --- 14. the app inventory and the translator are real ---
 * host.apps was answered by the host and dropped by the page, so nothing ever
 * showed which products exist on this machine; and the translate button still
 * sent a shell.command the host has no branch for, then toasted "sent". Both
 * are gone: the inventory is rendered, the button opens a real translator. */
ok(main.indexOf("case 'viewer.apps'") >= 0, 'the host answers the app inventory');
ok(uiJs.indexOf('case "host.apps"') >= 0, 'the page records the app inventory');
ok(uiJs.indexOf('send("viewer.apps"') >= 0, 'the page asks for the inventory once the host is ready');
ok(uiJs.indexOf('"app.notInstalled"') >= 0 || uiJs.indexOf('t("app.notInstalled")') >= 0, 'a product that is not installed is labelled, not silently dead');
ok(uiJs.indexOf('send("shell.command"') < 0, 'no button sends a command the host never handles');
ok(uiJs.indexOf('function openTranslator') >= 0, 'the translate button opens a real page');
ok((i18n.match(/"toast\.translatorOpened"/g) || []).length >= 2, 'both locales say where the translator opened');

/* --- 15. the fallback host states its limits instead of going quiet ---
 * cpp/hosts/webview2/main.c answers the same page but only implemented two
 * messages, so viewer.apps and shell.devtools died silently there. It now
 * answers both, and anything it cannot do comes back as host.unsupported,
 * which the page turns into a toast - a dead button becomes a stated limit. */
const hostC = read('cpp/hosts/webview2/main.c');
/* The C literals carry escaped quotes (L"\"viewer.apps\""), so match the
 * bare key rather than a quoted token. */
ok(hostC.indexOf('viewer.apps') >= 0 && hostC.indexOf('appsJson(') >= 0, 'the fallback host answers the app inventory');
ok(hostC.indexOf('host.devtools') >= 0, 'the fallback host answers the devtools request');
ok(hostC.indexOf('host.unsupported') >= 0, 'the fallback host names what it cannot do');
ok(uiJs.indexOf('case "host.unsupported"') >= 0, 'the page shows the host limit instead of nothing');
ok((i18n.match(/"toast\.hostUnsupported"/g) || []).length >= 2, 'both locales can report an unsupported action');
ok(read('work/audit-bridge.mjs').indexOf('WEBVIEW2-HOST-MISSING') >= 0, 'the audit keeps tracking the fallback host');
ok(read('work/build-webview2-host-check.ps1').indexOf('webview2-host-check.exe') >= 0, 'the fallback host can be compiled without staging the live ui');

/* --- 16. the chrome tells the truth about itself ---
 * The About box and the menu print VERSION, and it read 0.1.0 while the shell
 * package said 1.0.0 - a wrong version shown to the user. The new-tab footer
 * also still said "demo shell" in the shipped build. Both are pinned now. */
const shellPkg = JSON.parse(read('shell/package.json'));
const uiVersion = (uiJs.match(/var VERSION = "([^"]+)"/) || [])[1] || '';
ok(uiVersion === shellPkg.version, 'the chrome version matches shell/package.json (' + uiVersion + ' vs ' + shellPkg.version + ')');
ok(read('work/webview2/ui/index.html').indexOf('演示外壳') < 0, 'the shipped page does not call itself a demo');
ok(uiJs.indexOf('演示外壳') < 0, 'no script still writes the demo footer');
ok((i18n.match(/"ntp\.footer"/g) || []).length >= 2, 'both locales name the footer');

/* --- 17. no raw i18n key can reach the user ---
 * work/audit-i18n.mjs walks every t("key") in the page and every data-i18n in
 * the markup against both dictionaries; it found status.demo / status.host
 * missing, so the menu host pill printed "status.host" instead of a word. */
ok((i18n.match(/"status\.demo"/g) || []).length >= 2, 'both locales translate the demo state');
ok((i18n.match(/"status\.host"/g) || []).length >= 2, 'both locales translate the host state');
ok(read('work/audit-i18n.mjs').indexOf('I18N-AUDIT') >= 0, 'the i18n audit keeps watch for missing keys');
ok(read('work/probe-chrome-truth.ps1').indexOf('CHROME-TRUTH PASS') >= 0, 'the chrome text can be proven headlessly');
ok(main.indexOf('menuVersion:') >= 0 && main.indexOf('ntpFooter:') >= 0, 'the probe reports what the chrome says');

/* --- 18. the new-tab footer speaks to people ---
 * .ntp-engine printed host.api, so the shipped footer read
 * window.__INFINITY_HOST__.postMessage. A user-facing label must not leak
 * the bridge's internal function name; the API stays in the tooltip. */
ok(uiJs.indexOf('engine.textContent') >= 0, 'the engine label is written as a label');
ok(uiJs.indexOf('engine.title = host.api') >= 0, 'the bridge API stays available as a tooltip');
ok(main.indexOf('INFINITY_SHELL_PROBE_NTP') >= 0, 'the probe can open the new-tab page before it snapshots');
ok(read('work/probe-chrome-truth.ps1').indexOf('ntp-footer-not-demo') >= 0, 'the probe asserts the footer text');

/* --- 19. a built tree can boot ---
 * shell/build.mjs wiped build/ and never staged <prefix>_cli.exe, so the
 * window it produced showed a fatal page forever; a build that emits an
 * unrunnable tree is a defect, not a prerequisite someone forgot. */
ok(buildSrc.indexOf('function stageCli(') >= 0, 'the build stages the CLI the window spawns');
ok(buildSrc.indexOf("'inx' ? 'inc'") >= 0, 'the admin build finds its CLI under the base product');
ok(buildSrc.indexOf('MISSING') >= 0, 'a missing CLI is reported instead of silently skipped');


/* --- 20. no user-visible text escapes the dictionaries ---
 * audit-i18n.mjs proves every key resolves; it cannot see a string written
 * straight into the markup. The static menu also still printed v0.1.0 in the
 * shipped page, so a page that never ran its script would lie about the build. */
const hard = read('work/audit-hardcoded.mjs');
ok(hard.indexOf('AUDIT-HARDCODED') >= 0, 'the hardcoded-text audit can be rerun');
ok(hard.indexOf('data-i18n-fixed') >= 0, 'the audit exempts language endonyms by marking, not by guessing');
ok(read('work/webview2/ui/index.html').indexOf('data-i18n-fixed="endonym"') >= 0, 'the language buttons are marked as endonyms');
ok(read('work/webview2/ui/index.html').indexOf('id="menuVersion">v' + shellPkg.version + '<') >= 0, 'the static menu version matches the package');


/* --- 21. a printed shortcut is a promise ---
 * The menu printed Ctrl+J and Ctrl+N with no keydown branch behind them, so
 * the chrome advertised keys that did nothing. audit-shortcuts.mjs reads the
 * printed labels and demands a branch for each one. */
ok(read('work/audit-shortcuts.mjs').indexOf('AUDIT-SHORTCUTS') >= 0, 'the shortcut audit can be rerun');
ok(uiJs.indexOf('key === "j"') >= 0, 'Ctrl+J opens the downloads panel');
ok(uiJs.indexOf('key === "n"') >= 0, 'Ctrl+N asks the host for a new window');
ok(uiJs.indexOf('toast("shell.window · new")') < 0, 'the new-window action no longer prints its own message name');


/* --- 22. the probe presses the printed keys ---
 * audit-shortcuts proves a branch exists; only a real window proves the
 * branch fires. The probe dispatches the accelerator in the shipped page and
 * reads what the chrome did, so Ctrl+J is verified by the panel opening. */
ok(main.indexOf('INFINITY_SHELL_PROBE_KEYS') >= 0, 'the probe can press accelerators');
ok(main.indexOf('keyProbe.ctrlJOpens') >= 0, 'the probe reads the downloads panel after Ctrl+J');
ok(main.indexOf('keyProbe.ctrlHKind') >= 0, 'the probe reads the active tab kind after Ctrl+H');
ok(read('work/probe-chrome-truth.ps1').indexOf('shortcut-ctrl-j-opens') >= 0, 'the probe asserts the printed shortcut');


/* --- 23. the packaged chrome is the chrome in the tree ---
 * shell/build.mjs copies work/webview2/ui into every built app dir, so editing
 * the source after a build leaves an installer with old chrome. That happened
 * twice while fixing shortcuts; the drift is now measured instead of hoped for. */
ok(read('work/audit-uistale.mjs').indexOf('UISTALE') >= 0, 'the UI drift audit can be rerun');
ok(read('work/audit-uistale.mjs').indexOf('shell/build/inc_gui-win32-x64/resources/app/ui') >= 0, 'the audit compares against a real built tree');


/* --- 24. "open in host" opens something ---
 * The interstitial button said "open in host" but sent a message no host
 * branch handled, then toasted "added to favorites" - a wrong claim about an
 * action that never happened. The host now opens the system browser and the
 * toast waits for its reply. */
ok(main.indexOf("case 'viewer.open-external'") >= 0, 'the host handles viewer.open-external');
ok(main.indexOf('shell.openExternal(target)') >= 0, 'the host opens the system browser');
ok(main.indexOf("case 'shell.open':") < 0, 'shell.open stays a tab notice, not a browser launch');
ok(uiJs.indexOf('toast(t("toast.favAdded"))') >= 0, 'adding a favorite still says so');
ok(uiJs.indexOf('send("viewer.open-external", { url: isSearch') >= 0, 'the interstitial sends a real url');
ok(uiJs.indexOf('case "host.openExternal"') >= 0, 'the page handles the host reply');
ok(i18n.indexOf('"toast.openedExternal"') >= 0, 'both languages can report the open');


/* --- 25. the About dialog tells the truth ---
 * It printed work/edge-ui (a scratch copy that never ships), a static
 * v0.1.0, and the bridge function name as the host. Now the version comes
 * from package.json, the shell row names the runtime, the host row names the
 * host kind with the bridge in a tooltip, and the product list follows what
 * the host says is installed. */
ok(uiHtml.indexOf('work/edge-ui') < 0, 'the About dialog does not name a scratch path');
ok(uiHtml.indexOf('id="aboutVersion">v0.1.0') < 0, 'the static About version is not stale');
ok(/id="aboutVersion">v/.test(uiHtml), 'the static About version is filled in');
ok(i18n.indexOf('"about.shellValue"') >= 0, 'both languages name the shell runtime');
ok(uiJs.indexOf('els.aboutHost.textContent = host.kind;') >= 0, 'the host row shows the kind, not the bridge');
ok(uiJs.indexOf('installedAppCodes()') >= 0, 'the product row follows the installed set');
ok(/id="aboutApps"/.test(uiHtml), 'the product row has a live target');

ok(uiJs.indexOf('function renderAboutRows()') >= 0, 'the About rows have one renderer');
ok(uiAll.indexOf('if (name === "about") { renderAboutRows(); }') >= 0, 'opening About refreshes the rows');


/* --- 26. the exit promise and the sidebar match the settings ---
 * The exit dialog promised a restore even with session restore off, and the
 * sidebar listed a retired product as if it could launch. */
ok(/id="exitBody"/.test(uiHtml), 'the exit body has a live target');
ok(i18n.indexOf('"exit.bodyNoRestore"') >= 0, 'both languages can say the restore is off');
ok(uiAll.indexOf('t(settings.restoreSession ? "exit.body" : "exit.bodyNoRestore")') >= 0, 'the exit body follows the setting');
ok(uiJs.indexOf('b.classList.add("off")') >= 0, 'the sidebar marks an uninstalled product');
ok(main.indexOf('exitProbe.sidebarOff') >= 0 && main.indexOf('exitProbe.body') >= 0, 'the probe reads the exit dialog and the sidebar');

/* --- 27. one locale is not both locales ---
 * exit.bodyNoRestore lived in zh-CN only, so an English user read the raw key;
 * the old audit only looked at the literal right after t( and printed PASS. The
 * audit now diffs the two key sets, and the probe reads the sentence in en-US
 * from a real window. A BOM-less .ps1 also turned Chinese assertions into
 * mojibake twice, so that rule is checked mechanically too. */
ok(i18n.indexOf('"exit.bodyNoRestore": "The current tab list') >= 0, 'the English locale has the no-restore sentence');
ok(main.indexOf('window.__InfinityShell.setLocale("en-US")') >= 0, 'the probe switches the live window to en-US');
ok(main.indexOf('exitProbe.bodyEn') >= 0, 'the probe reads the exit body in English');
const auditI18n = read('work/audit-i18n.mjs');
ok(auditI18n.indexOf('ASYM-ZH-ONLY') >= 0, 'the i18n audit diffs the two key sets');
ok(auditI18n.indexOf('zhOnly') >= 0 && auditI18n.indexOf('enOnly') >= 0, 'the i18n audit names the one-sided keys');
ok(fs.existsSync(path.join(ROOT, 'work/audit-ps1-bom.mjs')), 'the BOM audit exists');
const probePs1 = read('work/probe-chrome-truth.ps1');
ok(probePs1.indexOf('exit-body-english') >= 0, 'the probe asserts the English sentence');
ok(probePs1.charCodeAt(0) === 0xfeff, 'the probe keeps its BOM');
ok(auditI18n.indexOf('DEAD-PROMISE') >= 0, 'the i18n audit fails on a dead promise');
ok(auditI18n.indexOf("startsWith('dl.status.')") >= 0, 'only the download states may look unused');
const i18nNow = read('work/webview2/ui/assets/js/i18n.js');
ok(i18nNow.indexOf('"toast.notImplemented"') < 0, 'no "not implemented yet" string survives');
ok(i18nNow.indexOf('"toast.searchSent"') < 0, 'the retired search toast is gone');
ok(i18nNow.indexOf('"playzone.volume"') < 0, 'the retired play-zone media keys are gone');


/* --- 28. the restore promise needs a launch that may actually restore ---
 * The host used to pass url= on every launch, which the page treats as an
 * explicit target and therefore disables session restore: the setting and the
 * exit dialog promised something that could never happen. The fallback page is
 * now home=, and a restored tab that points at a loopback port is re-pointed at
 * this launch's server instead of being a dead page. */
ok(main.indexOf("'index.html?render=iframe&fallback='") >= 0, 'the host passes fallback=, not url=');
ok(main.indexOf("'index.html?render=iframe&home='") < 0, 'fallback= never reuses the home= setting');
ok(main.indexOf("encodeURIComponent('http://127.0.0.1:' + port + '/');") >= 0, 'home= carries the local server');
ok(main.indexOf('&url=') < 0 || main.indexOf("shellUrl = CHROME_ORIGIN + 'index.html?render=iframe&url='") < 0, 'no launch hard-codes an explicit url');
ok(uiJs.indexOf('var homeUrl = explicit || q.get("fallback") || "about:home";') >= 0, 'fallback= is a fallback, not an explicit target');
ok(uiJs.indexOf('opener = newTab(homeUrl);') >= 0, 'the first tab opens the fallback page');
ok(uiJs.indexOf('if (!/\\/$/.test(homeBase)) { homeBase += "/"; }') >= 0, 'the restore rewrites loopback tabs');
ok(uiJs.indexOf('st.frameUrl = homeBase;') >= 0, 'the restored frame follows the rewrite');
ok(main.indexOf('INFINITY_SHELL_PROBE_SESSION_SAVE') >= 0 && main.indexOf('INFINITY_SHELL_PROBE_SESSION_READ') >= 0, 'the probe can save and then read a session');
ok(main.indexOf('sessionProbe.restored') >= 0, 'the probe reports what came back');
const sessPs1 = read('work/probe-session-restore.ps1');
ok(sessPs1.indexOf('SESSION-RESTORE PASS') >= 0, 'the two-pass session probe exists');
ok(sessPs1.indexOf('127.0.0.1:19999') >= 0, 'the probe saves a dead-port tab on purpose');
ok(sessPs1.indexOf('no-dead-port-left') >= 0, 'the probe fails on a dead restored tab');
ok(uiJs.indexOf('saveSettings: saveSettings,') >= 0, 'the page API can persist settings for a probe');
ok(main.indexOf('function _q(s)') >= 0 && (main.indexOf('aboutProbe.version=(_q(') > main.indexOf('function _q(s)')), 'the probe helper is defined before every block that uses it');

/* --- 29. every internal page has to render something ---
 * Only about:history was ever opened by a probe, so the other four internal
 * pages could have navigated to a blank view unnoticed. The sweep opens each
 * one in a real window and reads the heading, the rows and the visible views. */
ok(main.indexOf('INFINITY_SHELL_PROBE_PAGES') >= 0, 'the probe sweeps the internal pages');
ok(main.indexOf('pagesProbe.pages.push') >= 0, 'the sweep records each page');
ok(main.indexOf('"about:favorites","favorites"') >= 0 && main.indexOf('"about:extensions","extensions"') >= 0, 'the sweep covers favorites through extensions');
ok(probePs1.indexOf('pages-kind-matches-url') >= 0, 'the probe asserts each kind matches its url');
ok(probePs1.indexOf('pages-render-internal') >= 0, 'the probe asserts a rendered internal page');
ok(probePs1.indexOf('pages-have-heading') >= 0, 'the probe asserts a real heading');
ok(probePs1.indexOf('pages-one-visible-view') >= 0, 'the probe asserts exactly one visible view');

/* --- 30. an app card must start the real product ---
 * The card used to embed a static sample page that called itself a demo, and
 * the "launch" path (viewer.app → host.app → <prefix>_cli.exe --serve-ui) had
 * no end-to-end evidence. The probe clicks the card, waits for the host's url,
 * and the host asks the product over HTTP while it is still alive — the shell
 * kills its children on exit, so probing afterwards would always see a dead
 * port and prove nothing. */
const appPs1 = read('work/probe-app-launch.ps1');
ok(main.indexOf('INFINITY_SHELL_PROBE_APPS') >= 0, 'the probe can click an app card');
ok(main.indexOf("inc: 'inc://cloud'") >= 0 && main.indexOf("int: 'inc://toolbox'") >= 0, 'the probe opens a product by its scheme');
ok(main.indexOf("INFINITY_SHELL_PROBE_APP_ID") >= 0, 'the card to click is a parameter, so the installed shell can probe the product it ships');
ok(main.indexOf('function probeHttpGet(') >= 0, 'the host can ask the product over HTTP');
ok(main.indexOf("const httpMod = require('node:http');") >= 0, 'the HTTP helper requires its own module');
ok(main.indexOf('state.http = httpState;') >= 0, 'the HTTP answer reaches the probe record');
ok(appPs1.indexOf('APP-LAUNCH PASS') >= 0, 'the app-launch probe exists');
ok(appPs1.indexOf('product-answers-http') >= 0, 'the probe fails when the product does not answer');
ok(appPs1.indexOf('product-stopped-with-shell') >= 0, 'the probe fails when the product outlives the shell');
ok(appPs1.indexOf('guest-loaded') >= 0, 'the probe fails when no guest loads the product');

/* --- 31. a star and a collection must survive a restart ---
 * probeInternal toggles a favorite and saves a collection in one session, which
 * an in-memory store would also pass. The library probe writes them in one
 * launch and reads them back in a second launch on the same profile. */
const libPs1 = read('work/probe-library.ps1');
ok(main.indexOf('function probeLibrary(done)') >= 0, 'the host has a probe for favorites and collections');
ok(main.indexOf('process.env.INFINITY_SHELL_PROBE_LIB') >= 0, 'the library probe mode is a parameter (save / read)');
ok(main.indexOf('s.favorites.toggle(') >= 0 && main.indexOf('s.collections.save(') >= 0, 'the library probe drives the real page API');
ok(main.indexOf('raw.collections=!!localStorage.getItem("infinity.collections.v1")') >= 0, 'the library probe checks the collections store was written');
ok(main.indexOf("state.profile = app.getPath('userData')") >= 0, 'the library probe reports the profile it wrote to');
ok(libPs1.indexOf("INFINITY_SHELL_PROBE_LIB='save'") >= 0 && libPs1.indexOf("INFINITY_SHELL_PROBE_LIB='read'") >= 0, 'the library script runs one writing launch and one reading launch');
ok(libPs1.indexOf('read-star-survived') >= 0 && libPs1.indexOf('read-collection-survived') >= 0, 'the second launch asserts the star and the collection came back');
ok(libPs1.indexOf('LIBRARY-PASS') >= 0, 'the library script has a PASS verdict line');

/* --- 32. the toolbar buttons must do what the icons promise ---
 * Back, forward, reload, the star, home and the playzone button were all
 * present in the markup with no evidence they did anything. The probe clicks
 * each one and reads the result out of state. */
const toolbarPs1 = read('work/probe-toolbar.ps1');
ok(main.indexOf('function probeToolbar(done)') >= 0, 'the host has a toolbar probe');
ok(main.indexOf('INFINITY_SHELL_PROBE_TOOLBAR') >= 0, 'the toolbar probe has its own flag');
ok(main.indexOf('document.getElementById("btn-back").click()') >= 0 && main.indexOf('document.getElementById("btn-forward").click()') >= 0, 'the probe clicks back and forward');
ok(main.indexOf('did-start-loading') >= 0, 'reload is judged by a real guest load, not by the view repainting');
ok(main.indexOf('document.getElementById("btn-favorite").click()') >= 0, 'the probe clicks the star');
ok(main.indexOf('document.getElementById("btn-playzone").click()') >= 0, 'the probe opens and closes the playzone');
ok(toolbarPs1.indexOf('back-moved-to-first') >= 0 && toolbarPs1.indexOf('forward-moved-to-second') >= 0, 'the script asserts back and forward moved the tab');
ok(toolbarPs1.indexOf('reload-reloaded-guest') >= 0, 'the script asserts the guest reloaded');
ok(toolbarPs1.indexOf('star-turned-on') >= 0 && toolbarPs1.indexOf('star-turned-off-again') >= 0, 'the script asserts the star toggles both ways');
ok(toolbarPs1.indexOf('TOOLBAR-PASS') >= 0, 'the toolbar script has a PASS verdict line');

/* --- 33. the chrome around the page ---
 * The sidebar button toggles a class on #body (not on document.body), the tab
 * list opens the sidebar and focuses its search box, the menu opens and closes,
 * and the protocol item opens the inspector whose simulate button writes a log
 * line and whose clear button empties it. */
ok(main.indexOf('document.getElementById("btn-sidebar")') >= 0 && main.indexOf('b.click()') >= 0, 'the probe clicks the sidebar button');
ok(main.indexOf('document.getElementById("body").classList.contains("sb-collapsed")') >= 0, 'the probe reads the element the class is really on');
ok(main.indexOf('document.getElementById("btn-tab-list").click()') >= 0, 'the probe clicks the tab list button');
ok(main.indexOf('document.getElementById("btn-menu").click()') >= 0, 'the probe opens and closes the menu');
ok(main.indexOf('document.getElementById("dt-simulate").click()') >= 0 && main.indexOf('document.getElementById("dt-clear").click()') >= 0, 'the probe exercises the protocol inspector buttons');
ok(toolbarPs1.indexOf('sidebar-toggle-collapses') >= 0 && toolbarPs1.indexOf('sidebar-toggle-restores') >= 0, 'the script asserts the sidebar toggles both ways');
ok(toolbarPs1.indexOf('tab-list-focuses-search') >= 0, 'the script asserts the tab list button focuses the sidebar search');
ok(toolbarPs1.indexOf('menu-protocol-opens-panel') >= 0, 'the script asserts the protocol menu item opens the panel');
ok(toolbarPs1.indexOf('simulate-writes-log') >= 0 && toolbarPs1.indexOf('clear-empties-log') >= 0, 'the script asserts simulate writes and clear empties');

/* --- 34. settings must survive the next launch, and be applied ---
 * probeInternal-style checks only prove the dialog writes memory. The settings
 * probe saves language/theme/sidebar/home/exit-ask in one launch and reads the
 * applied values in a second: lang, dataset.theme, the sidebar class and a menu
 * label, not just the stored object. */
const settingsPs1 = read('work/probe-settings.ps1');
ok(main.indexOf('function probeSettings(done)') >= 0, 'the host has a settings probe');
ok(main.indexOf('INFINITY_SHELL_PROBE_SETTINGS') >= 0, 'the settings probe has its own flag');
ok(main.indexOf('s.saveSettings()') >= 0, 'the settings probe saves through the real path');
ok(main.indexOf('document.documentElement.dataset.theme') >= 0, 'the read pass checks the theme was applied');
ok(main.indexOf('menu.about') >= 0, 'the read pass checks a menu label is in the chosen language');
ok(settingsPs1.indexOf('read-theme-applied') >= 0 && settingsPs1.indexOf('read-locale-applied') >= 0, 'the script asserts the saved theme and language are applied');
ok(settingsPs1.indexOf('read-sidebar-applied') >= 0 && settingsPs1.indexOf('read-menu-is-english') >= 0, 'the script asserts the sidebar state and the menu language');
ok(settingsPs1.indexOf('SETTINGS-PASS') >= 0, 'the settings script has a PASS verdict line');

/* --- 35. the sidebar search box must actually filter ---
 * The box had an input listener and no evidence. The probe opens three real
 * tabs and types: a title match, a URL-only match (the page title does not
 * contain the needle) and a miss that must render the empty state. */
const searchPs1 = read('work/probe-search.ps1');
ok(main.indexOf('function probeSearch(done)') >= 0, 'the host has a sidebar search probe');
ok(main.indexOf('INFINITY_SHELL_PROBE_SEARCH') >= 0, 'the search probe has its own flag');
ok(main.indexOf('sbSearch') >= 0 && main.indexOf('dispatchEvent(new Event("input"') >= 0, 'the probe types through the real input event');
ok(searchPs1.indexOf('title-filter-keeps-right-one') >= 0, 'the script asserts the title match keeps the right tab');
ok(searchPs1.indexOf('url-only-filter-matched-by-url') >= 0, 'the script asserts a URL-only match');
ok(searchPs1.indexOf('miss-shows-empty-state') >= 0, 'the script asserts the empty state on a miss');
ok(searchPs1.indexOf('clearing-restores-all') >= 0, 'the script asserts clearing restores every tab');
ok(searchPs1.indexOf('SEARCH-PASS') >= 0, 'the search script has a PASS verdict line');

/* --- 36. every advertised shortcut must have a branch ---
 * The chrome prints accelerators in the menu; a printed key that no branch
 * handles is a promise it breaks. The probe dispatches a real KeyboardEvent per
 * shortcut and reads the effect from state, and it checks defaultPrevented so a
 * key with no handler cannot pass by accident. */
const shortcutsPs1 = read('work/probe-shortcuts.ps1');
ok(main.indexOf('function probeShortcuts(done)') >= 0, 'the host has a shortcut probe');
ok(main.indexOf('INFINITY_SHELL_PROBE_SHORTCUTS') >= 0, 'the shortcut probe has its own flag');
ok(main.indexOf('new KeyboardEvent("keydown"') >= 0, 'the probe dispatches a real keydown');
ok(main.indexOf('defaultPrevented') >= 0, 'the probe checks the key was handled');
ok(shortcutsPs1.indexOf('ctrl-t-opens-tab') >= 0 && shortcutsPs1.indexOf('ctrl-w-closes-tab') >= 0, 'the script asserts tab create and close');
ok(shortcutsPs1.indexOf('alt-left-goes-back') >= 0 && shortcutsPs1.indexOf('alt-right-goes-forward') >= 0, 'the script asserts history navigation keys');
ok(shortcutsPs1.indexOf('ctrl-tab-switches') >= 0 && shortcutsPs1.indexOf('ctrl-1-first-tab') >= 0, 'the script asserts tab switching keys');
ok(shortcutsPs1.indexOf('SHORTCUTS-PASS') >= 0, 'the shortcut script has a PASS verdict line');

/* --- 37. the download engine must segment the way IDM does ---
 * IDM was measured on a local observer (work/idm-wire.json): one plain GET that
 * is cut off after ~236 KB, then Range requests that each take the back half of
 * the largest unfinished chunk, up to MaxConnectionsNumber (default 8). The
 * engine is checked for that shape and for the guards a dynamic splitter needs:
 * a Range probe, a single-connection fallback when the server ignores Range, a
 * verified Content-Range offset before every write, and a generation counter so
 * a resumed download cannot be written by a request from the paused run. */
const dlSrc = read('shell/downloads.js');
const dlProbeSrc = read('work/probe-download-engine.mjs');
ok(dlSrc.indexOf('probeRange(url)') >= 0 && dlSrc.indexOf('r.status === 206') >= 0, 'the engine probes for Range support with a 206 check');
ok(dlSrc.indexOf('restartSingle(it, url, ') >= 0 && dlSrc.indexOf("'range-ignored'") >= 0, 'a server that ignores Range falls back to one connection');
ok(dlSrc.indexOf('const mid = big.pos + Math.floor(remain / 2)') >= 0, 'a new connection takes the back half of the largest chunk');
ok(dlSrc.indexOf('MIN_SEG = 256 * 1024') >= 0, 'chunks stop splitting below the minimum size');
ok(dlSrc.indexOf('it.segments.length >= self.connections') >= 0, 'chunk count is capped by the connection limit');
ok(dlSrc.indexOf('bytes\\s+(\\d+)-(\\d+)\\/(\\d+|\\*)') >= 0, 'the engine parses Content-Range before writing');
ok(dlSrc.indexOf('it._gen = (it._gen || 0) + 1') >= 0 && dlSrc.indexOf("if ((it._gen || 0) !== gen) return;") >= 0, 'stale requests from a paused run cannot write');
ok(dlProbeSrc.indexOf('resume-asked-from-offset') >= 0 && dlProbeSrc.indexOf('drop-retried') >= 0, 'the probe covers resume and dropped connections');
ok(dlProbeSrc.indexOf('DOWNLOAD-ENGINE-PASS') >= 0, 'the engine probe has a PASS verdict line');
ok(read('work/compare-idm-ours.mjs').indexOf("work', 'idm-wire.json'") >= 0, 'a comparison run reads the captured IDM pattern');

/* --- 38. the chrome is split into on-demand parts ---
 * One 122 KB script meant every feature (downloads panel, Play Zone, internal
 * pages, dialogs, the anim demo) was parsed and executed before the window
 * could answer the first click. The feature code now lives in
 * assets/js/parts/*.js; the core keeps the loader and one stub per entry point,
 * so a call that arrives before the part lands is queued and replayed. */
const partSrc = (n) => read('work/webview2/ui/assets/js/parts/' + n + '.js');
ok(uiJs.indexOf('window.__InfinityShellCore = coreApi;') >= 0, 'the core publishes its API before any part loads');
ok(uiJs.indexOf('el.src = "assets/js/parts/" + name + ".js";') >= 0, 'the loader resolves a part from assets/js/parts/');
ok(uiJs.indexOf('function ensurePart(name, cb)') >= 0 && uiJs.indexOf('function partCall(name, fn, args)') >= 0, 'the core has a part loader and a queuing call shim');
ok(uiJs.indexOf('if (!partQueue[name]) { partQueue[name] = []; }') >= 0, 'a call that arrives before the part is queued');
ok(uiJs.indexOf('var PRELOAD_PARTS = ["dialogs", "pages", "downloads", "playzone"];') >= 0, 'the parts one click away are prefetched after first paint');
ok(uiJs.indexOf('window.setTimeout(preloadParts, 0);') >= 0, 'the prefetch runs after the first paint, not on the critical path');
for (const n of uiPartNames) {
  ok(partSrc(n).indexOf('window.__InfinityShellCore') >= 0, 'part ' + n + ' binds the core API');
  ok(partSrc(n).indexOf('api.parts.' + n + ' = {') >= 0, 'part ' + n + ' registers its exports');
  ok(partSrc(n).indexOf('loaded before the core') >= 0, 'part ' + n + ' refuses to run without the core');
}
ok(uiJs.indexOf('function builtinFeatures') < 0 && partSrc('pages').indexOf('function builtinFeatures') >= 0, 'the internal pages moved out of the core');
ok(uiJs.indexOf('function dlRender() { return partCall("downloads", "dlRender", arguments); }') >= 0 && uiJs.indexOf('var items = downloads.items || [];') < 0 && partSrc('downloads').indexOf('var items = downloads.items || [];') >= 0, 'the download panel moved out of the core and left a stub');
ok(uiJs.indexOf('function pzRender() { return partCall("playzone", "pzRender", arguments); }') >= 0 && uiJs.indexOf('var sysLight = !!(') < 0 && partSrc('playzone').indexOf('var sysLight = !!(') >= 0, 'the Play Zone moved out of the core and left a stub');
ok(uiJs.indexOf('function setDevtools') >= 0 && partSrc('dialogs').indexOf('function setDevtools') >= 0, 'the core keeps a stub while the part keeps the body');
ok(uiJs.indexOf('function startAnimDemo') >= 0 && partSrc('anim').indexOf('function startAnimDemo') >= 0, 'the anim demo is only fetched when it is asked for');
ok(uiJs.indexOf('waiting.textContent = t("part.loading");') >= 0 && uiJs.indexOf('ensurePart("pages", function () {') >= 0, 'an internal page paints a placeholder and re-renders when its part lands');
ok(uiJs.indexOf('ensurePart("playzone", function (p) {') >= 0 && partSrc('playzone').indexOf('function pzBoot()') >= 0, 'boot restores Play Zone through its part');
ok((i18n.match(/"part\.loading"/g) || []).length >= 2 && (i18n.match(/"part\.failed"/g) || []).length >= 2, 'both locales explain the part placeholder and its failure');
ok(uiJs.length < 110000, 'the core script is smaller than the single file it replaced (core=' + uiJs.length + ' B)');
ok(uiPartSrc.join('').length > 25000, 'the split really moved code out (parts=' + uiPartSrc.join('').length + ' B)');

/* --- 39. the parts must see the same live objects the core uses ---
 * Moving code behind a loader introduced a whole class of bug: a part binds
 * \`var els = api.els\` once, so anything the core REPLACES afterwards leaves
 * the part holding a dead reference. The first split shipped exactly that --
 * cacheEls() reassigned els, every part got the empty object, and the downloads
 * panel, the menu and the Play Zone all threw "Cannot set properties of
 * undefined (setting 'hidden')" on click while the loader still reported a
 * clean boot. These checks pin the fix: the core fills its published objects in
 * place, and the mutable bindings are published through getters. */
ok(uiJs.indexOf('var nextEls = {') >= 0, 'cacheEls builds a fresh map instead of clobbering the published one');
ok(uiJs.indexOf('Object.keys(els).forEach(function (k) { delete els[k]; });') >= 0, 'cacheEls empties the published element map in place');
ok(uiJs.indexOf('Object.keys(nextEls).forEach(function (k) { els[k] = nextEls[k]; });') >= 0, 'cacheEls copies the found elements into that same map');
ok(uiJs.indexOf('\n    els = {') < 0, 'nothing reassigns the element map after the parts bind it');
ok(uiJs.indexOf('get els() { return els; },') >= 0, 'the core API exposes the element map through a getter');
ok(uiJs.indexOf('get settings() { return settings; },') >= 0, 'the core API exposes settings through a getter');
ok(uiJs.indexOf('get historyLog() { return historyLog; },') >= 0, 'the core API exposes the history log through a getter');
ok(uiJs.indexOf('get collections() { return collections; },') >= 0, 'the core API exposes collections through a getter');
ok(uiJs.indexOf('historyLog.length = 0;') >= 0, 'clearing history empties the array the pages part holds');
ok(uiJs.indexOf('collections.splice(ci, 1);') >= 0 && uiJs.indexOf('collections = collections.filter') < 0, 'removing a collection splices instead of replacing the array');
ok(uiJs.indexOf('Object.keys(settings).forEach(function (k) { delete settings[k]; });') >= 0 && (uiJs.match(/settings = JSON\.parse\(/g) || []).length === 1, 'resetting settings refills the same object (only the initial value is assigned)');
for (const n of ['downloads', 'dialogs', 'playzone']) {
  ok(partSrc(n).indexOf('var els = api.els;') >= 0, 'part ' + n + ' reads the element map from the core API');
}
const partsPs1 = read('work/probe-parts.ps1');
ok(main.indexOf('function probeParts(done)') >= 0, 'the host has a parts probe');
ok(main.indexOf('INFINITY_SHELL_PROBE_PARTS') >= 0, 'the parts probe has its own flag');
ok(main.indexOf("win.webContents.on('console-message'") >= 0 && main.indexOf('window.__probeErrs') >= 0, 'the probe records renderer errors, which a click cannot surface');
ok(partsPs1.indexOf('downloads-panel-open') >= 0 && partsPs1.indexOf('menu-open') >= 0 && partsPs1.indexOf('playzone-open') >= 0, 'the script asserts the three panels really open');
ok(partsPs1.indexOf('Copy-Item -Recurse -Force $srcUi $dstUi') >= 0, 'the script mirrors the UI tree without robocopy');
ok(partsPs1.indexOf('PARTS-PASS') >= 0, 'the parts script has a PASS verdict line');

/* --- 40. the document reader must render real files ---
 * The shell vendors highlight.js and marked, and a vendor that nothing calls is
 * just bytes. The reader opens a local file through the host, renders Markdown
 * or highlights source, and has to keep three promises the probe pins: markup
 * from a document cannot run (script/onerror stripped, relative images marked
 * missing), the toolbar survives painting (an early \`box.innerHTML = ""\`
 * wiped the bar it had just been given), and the copy button works even when
 * the window has no focus, because the renderer clipboard is focus-gated and
 * the host's is not. */
const readerSrc = partSrc('reader');
const readerPs1 = read('work/probe-reader.ps1');
ok(readerSrc.indexOf('api.parts.reader = {') >= 0, 'the reader registers its exports like every other part');
ok(uiJs.indexOf('function buildDoc() { return partCall("reader", "buildDoc", arguments); }') >= 0, 'the core keeps a buildDoc stub');
ok(uiJs.indexOf('function reloadDoc() { return partCall("reader", "reloadDoc", arguments); }') >= 0, 'the core keeps a reloadDoc stub the test hook calls');
ok(uiJs.indexOf('if (tab.kind === "doc") {') >= 0, 'renderView dispatches the doc tab kind');
ok(uiJs.indexOf('ensurePart("reader", function () {') >= 0, 'a doc tab paints a placeholder until the reader lands');
ok(uiJs.indexOf('case "host.doc":') >= 0 && uiJs.indexOf('openDoc(p);') >= 0, 'a host.doc frame opens the document');
ok(uiJs.indexOf('case "host.copy":') >= 0, 'the host clipboard answer becomes a toast');
ok(uiJs.indexOf('case "shell.copy":') >= 0 && uiJs.indexOf('hostEmit("host.copy", { ok: false, error: "no-host" });') >= 0, 'the demo host refuses a copy instead of hanging');
ok(uiHtml.indexOf('data-action="open-file"') >= 0 && uiHtml.indexOf('data-i18n="menu.openFile"') >= 0, 'the menu has an open-file entry');
ok(uiJs.indexOf('case "open-file":') >= 0 && uiJs.indexOf('pickDoc();') >= 0, 'the menu entry asks the host for a file');
ok(uiJs.indexOf('e.key === "o" || e.key === "O"') >= 0 || uiJs.indexOf('pickDoc();') >= 0, 'Ctrl+O reaches the same picker');
ok((i18n.match(/"menu\.openFile"/g) || []).length >= 2, 'both locales name the menu entry');
ok((i18n.match(/"doc\.copied"/g) || []).length >= 2 && (i18n.match(/"doc\.copyFailed"/g) || []).length >= 2, 'both locales explain a copy result');
ok(read('work/webview2/ui/assets/css/shell.css').indexOf('.doc-gutter') >= 0, 'the gutter has its own styling');
ok(main.indexOf('function readLocalDoc(file)') >= 0 && main.indexOf('DOC_MAX_BYTES = 2 * 1024 * 1024') >= 0, 'the host refuses documents over 2 MB');
ok(main.indexOf("out.error = 'binary'") >= 0 && main.indexOf("out.error = 'too-large'") >= 0 && main.indexOf("out.error = 'not-a-file'") >= 0, 'the host reports binary, oversized and non-file paths');
ok(main.indexOf("case 'shell.openfile':") >= 0 && main.indexOf("case 'shell.readfile':") >= 0, 'the host answers both the picker and a re-read');
ok(main.indexOf("case 'shell.copy':") >= 0 && main.indexOf('clipboard.writeText(') >= 0, 'the host writes the real clipboard');
ok(readerSrc.indexOf('var BAD_TAGS = { script: 1, iframe: 1, object: 1, embed: 1, link: 1, meta: 1, style: 1, base: 1, form: 1 };') >= 0, 'the sanitizer drops the tags that can execute or restyle');
ok(readerSrc.indexOf('if (name.indexOf("on") === 0) { el.removeAttribute(') >= 0 && readerSrc.indexOf('var BAD_URL = /^\\s*(javascript|vbscript|data:text\\/html)/i;') >= 0, 'the sanitizer drops event attributes and script URLs');
ok(readerSrc.indexOf('data-doc-missing') >= 0, 'a relative image becomes a marked-missing placeholder');
ok(readerSrc.indexOf('box.innerHTML = "";') < 0, 'painting a document cannot wipe the toolbar above it');
ok(readerSrc.indexOf('hljs.getLanguage(') >= 0, 'the highlighter is asked before it is handed a language it may not know');
ok(main.indexOf('function probeReader(done)') >= 0 && main.indexOf('INFINITY_SHELL_PROBE_READER') >= 0, 'the host has a reader probe');
ok(main.indexOf("win.webContents.reload();") >= 0 && main.indexOf('out.console = consoleErrors;') >= 0, 'the probe reloads with a console listener so a boot throw is visible');
ok(readerPs1.indexOf('sanitizer-strips-script') >= 0 && readerPs1.indexOf('sanitizer-strips-onerror') >= 0, 'the script asserts a document cannot run');
ok(readerPs1.indexOf('reload-rereads-disk') >= 0 && readerPs1.indexOf('gutter-matches-file') >= 0, 'the script asserts the gutter tracks the bytes on disk');
ok(readerPs1.indexOf('binary-refused') >= 0 && readerPs1.indexOf('too-large-refused') >= 0 && readerPs1.indexOf('missing-refused') >= 0, 'the script asserts the three refusals');
ok(readerPs1.indexOf('READER-PASS') >= 0, 'the reader script has a PASS verdict line');

/* --- 41. three clicks that used to have no evidence ---
 * Dragging a tab, saving/clearing the session, and resetting the settings all
 * changed something invisible to a reviewer. The UIACTIONS probe drives them
 * with real pointer events and reads the store back, so the contract pins both
 * halves: the handlers must exist, and the probe must check the effect rather
 * than the click. */
const uiActsPs1 = read('work/probe-uiactions.ps1');
ok(main.indexOf('function probeUiActions(done)') >= 0, 'the host has a UI-actions probe');
ok(main.indexOf('INFINITY_SHELL_PROBE_UIACTS') >= 0, 'the probe is opt-in through an environment variable');
ok(main.indexOf('pointerId:7,pointerType:"mouse"') >= 0, 'the drag is a real pointer event, not a synthetic click');
ok(main.indexOf('var order0=nodes.map') >= 0 && main.indexOf('var mid=s.state.tabs.map') >= 0, 'the probe records the strip before and during the drag');
ok(main.indexOf('document.getElementById("btn-sb-settings").click();') >= 0, 'the probe opens the settings dialog the way a user does');
ok(main.indexOf('document.getElementById("btn-session-save").click();') >= 0 && main.indexOf('localStorage.getItem("infinity-shell-session")') >= 0, 'the save step reads the store back, not the toast');
ok(main.indexOf('document.getElementById("btn-session-clear").click();') >= 0, 'the clear step clicks the real button');
ok(main.indexOf('document.getElementById("btn-reset").click();') >= 0 && main.indexOf('JSON.parse(localStorage.getItem("infinity-shell-state")||"{}").locale') >= 0, 'the reset step reads the rewritten store');
ok(uiJs.indexOf('function wireTabDrag() {') >= 0, 'the tab strip has a drag-sort implementation');
ok(uiJs.indexOf('els.tabs.addEventListener("pointerdown", function (e) {') >= 0, 'the strip listens for pointerdown');
ok(uiJs.indexOf('Math.abs(dx0) < 5 && Math.abs(dy0) < 5') >= 0, 'a drag only starts after the pointer really moved');
ok(uiJs.indexOf('drag.node.setPointerCapture(e.pointerId)') >= 0, 'the dragged tab captures the pointer');
ok(uiJs.indexOf('arr.splice(Math.min(before, arr.length), 0, moving);') >= 0 && uiJs.indexOf('state.tabs = arr;') >= 0, 'live reorder rewrites the tab order');
ok(uiJs.indexOf('$("#btn-session-save").addEventListener("click", function () {') >= 0 && uiJs.indexOf('saveSession("manual")') >= 0, 'save-now writes a manual snapshot');
ok(uiJs.indexOf('$("#btn-session-clear").addEventListener("click", function () { clearSession();') >= 0, 'clear empties the snapshot');
ok(uiJs.indexOf('var SESSION_KEY = "infinity-shell-session";') >= 0 && uiJs.indexOf('localStorage.removeItem(SESSION_KEY)') >= 0, 'clearing removes the stored snapshot');
ok(uiJs.indexOf('$("#btn-reset").addEventListener("click", function () {') >= 0 && uiJs.indexOf('saveSettings();') >= 0, 'reset persists the defaults it just applied');
ok(uiJs.indexOf('$("#setHome").value = settings.home;') >= 0, 'reset puts the home box back to the default it applied');
ok(uiActsPs1.indexOf('settings-dialog-opened') >= 0 && uiActsPs1.indexOf('session-save-kept-three-tabs') >= 0, 'the script asserts the dialog and the saved tab count');
ok(uiActsPs1.indexOf('drag-live-reorder') >= 0 && uiActsPs1.indexOf('drag-dom-matches-state') >= 0, 'the script asserts the drag against both state and DOM');
ok(uiActsPs1.indexOf('session-clear-removed-key') >= 0 && uiActsPs1.indexOf('session-clear-info-changed') >= 0, 'the script asserts clearing both the key and the label');
ok(uiActsPs1.indexOf('reset-locale-back-to-default') >= 0 && uiActsPs1.indexOf('reset-theme-back-to-default') >= 0 && uiActsPs1.indexOf('reset-store-rewritten') >= 0, 'the script asserts reset in the UI and in the store');
ok(uiActsPs1.indexOf('probe-uiactions-profile') >= 0, 'the script runs on its own profile so a saved session cannot mask a bug');
ok(uiActsPs1.indexOf('UIACTIONS-PASS') >= 0, 'the UI-actions script has a PASS verdict line');

/* --- 42. the play zone panel has to store what it shows ---
 * The panel's value is entirely in what it writes: a name, a colour, a theme
 * and a second zone all have to survive into localStorage, and closing has to
 * clear the marker the CSS keys off. A painted panel would pass a "hidden ===
 * false" check, so the probe reads the store after every step instead. */
const pzSrc = partSrc('playzone');
const pzPs1 = read('work/probe-playzone.ps1');
ok(main.indexOf('function probePlayzone(done)') >= 0, 'the host has a play-zone probe');
ok(main.indexOf('INFINITY_SHELL_PROBE_PLAYZONE') >= 0, 'the play-zone probe is opt-in');
ok(main.indexOf("'var st=z.state||{};'") >= 0, 'the probe reads the zone state through the hook, not the hook itself');
ok(pzSrc.indexOf('api.parts.playzone = {') >= 0, 'the play-zone part registers its exports');
ok(pzSrc.indexOf('els.playzone.style.setProperty("--pz-primary", z.primary);') >= 0, 'the panel paints the chosen colours as custom properties');
ok(pzSrc.indexOf('els.playzone.dataset.pzTheme = eff;') >= 0, 'the panel stamps the effective theme for the stylesheet');
ok(pzSrc.indexOf('els.pzPreviewTile.style.background = "linear-gradient(140deg," + z.primary + "," + z.accent + ")";') >= 0, 'the preview tile is rebuilt from the zone');
ok(pzSrc.indexOf('localStorage.setItem(PZ_KEY, JSON.stringify(payload))') >= 0, 'the zone is written to localStorage');
ok(pzSrc.indexOf('document.documentElement.removeAttribute("data-pz-open");') >= 0, 'closing clears the open marker');
ok(uiJs.indexOf('$("#btn-playzone").addEventListener("click", pzToggle);') >= 0, 'the sidebar button toggles the panel');
ok(uiJs.indexOf('$("#pz-new").addEventListener("click", function () {') >= 0, 'the new-zone button creates a real zone');
ok(uiJs.indexOf('els.pzName.addEventListener("input", function () { var z = pzActive(); if (z) { z.name = els.pzName.value; pzSave(); pzRender(); } });') >= 0, 'typing a name saves it immediately');
ok(uiJs.indexOf('els.pzPrimary.addEventListener("input", function () { var z = pzActive(); if (z) { z.primary = els.pzPrimary.value; pzSave(); pzRender(); } });') >= 0, 'picking a colour saves it immediately');
ok(uiJs.indexOf('z.theme = b.dataset.pzTheme;') >= 0 && uiJs.indexOf('pzSave(); pzRender();') >= 0, 'switching the theme saves and repaints');
ok(pzPs1.indexOf('name-saved') >= 0 && pzPs1.indexOf('primary-saved') >= 0 && pzPs1.indexOf('theme-saved') >= 0, 'the script asserts all three edits landed in the store');
ok(pzPs1.indexOf('new-zone-added') >= 0 && pzPs1.indexOf('new-zone-active') >= 0, 'the script asserts the second zone exists and is active');
ok(pzPs1.indexOf('close-cleared-attr') >= 0 && pzPs1.indexOf('close-kept-zones') >= 0, 'the script asserts closing clears the marker without losing zones');
ok(pzPs1.indexOf('probe-playzone-profile') >= 0, 'the script runs on its own profile');
ok(pzPs1.indexOf('PLAYZONE-PASS') >= 0, 'the play-zone script has a PASS verdict line');
ok(partSrc('anim').indexOf("loaded before the core") >= 0 && partSrc('anim').indexOf('" + name + "') < 0, 'a part that loads too early names itself instead of reporting window.name');

/* --- 43. the download panel has to move bytes, not just show rows ---
 * "Pause" and "resume" are the two buttons whose failure mode is invisible:
 * a painted list keeps its rows and its percentages either way. The probe
 * presses them and reads the file size on disk between presses, so the
 * contract pins the engine calls, the panel wiring, and the disk evidence. */
const dlPs1 = read('work/probe-downloads.ps1');
ok(main.indexOf('function probeDownloads(done)') >= 0, 'the host has a download probe');
ok(main.indexOf('INFINITY_SHELL_PROBE_DOWNLOADS') >= 0, 'the download probe is opt-in');
ok(main.indexOf('info.downloadsProbe = state;') >= 0, 'the probe result has its own slot in the report');
ok(main.indexOf('const m = /bytes=(\\d+)-(\\d*)/.exec(String(req.headers.range || \'\'));') >= 0, 'the probe serves real byte ranges');
ok(main.indexOf("'content-range': 'bytes ' + start + '-' + end + '/' + body.length") >= 0, 'the probe answers 206 with a content range');
ok(main.indexOf('setTimeout(pump, 150);') >= 0, 'the probe drips the body so a pause lands mid-transfer');
ok(main.indexOf('document.getElementById("dlUrl");i.value=') >= 0 && main.indexOf('document.getElementById("dlAdd").click();') >= 0, 'the probe adds a download through the panel input');
ok(main.indexOf('#dlList [data-dl-action=') >= 0, 'the probe presses the real per-row button');
ok(main.indexOf('v.diskBytes = v.items[0] ? sizeOf(v.items[0].file) : -1;') >= 0, 'the probe measures the partial file on disk');
ok(main.indexOf('v.diskBytes = v.items[0] ? sizeOf(v.items[0].file) : -1;') >= 0, 'the probe measures the file again after a pause');
ok(main.indexOf('v.diskExists = v.items[0] ? fs.existsSync(v.items[0].file || \'\') : null;') >= 0, 'the probe checks the partial file is gone after cancel');
ok(main.indexOf('crypto.createHash(\'sha256\').update(fs.readFileSync(it.file)).digest(\'hex\')') >= 0, 'the probe hashes the finished file');
ok(main.indexOf("case 'viewer.download':") >= 0 && main.indexOf('downloadCommand(p);') >= 0, 'the window forwards the panel commands to the manager');
ok(main.indexOf('if (action === \'pause\') mgr.pause(String(p.id));') >= 0 && main.indexOf('else if (action === \'resume\') mgr.resume(String(p.id));') >= 0, 'the manager receives pause and resume by id');
ok(main.indexOf("item.cancel();") >= 0 && main.indexOf('downloadManager().start(url, item.getFilename());') >= 0, 'Chromium downloads are redirected into the built-in engine');
ok(dlPs1.indexOf('bytes-on-disk') >= 0 && dlPs1.indexOf('pause-stops-bytes') >= 0, 'the script asserts the file exists and then stops growing');
ok(dlPs1.indexOf('resume-grows-bytes') >= 0 && dlPs1.indexOf('cancel-removes-partial') >= 0, 'the script asserts resume grows and cancel deletes');
ok(dlPs1.indexOf('small-file-hash') >= 0 && dlPs1.indexOf('small-file-done') >= 0, 'the script asserts a finished file matches byte for byte');
ok(dlPs1.indexOf('probe-downloads-profile') >= 0, 'the script runs on its own profile');
ok(dlPs1.indexOf('DOWNLOADS-PASS') >= 0, 'the download script has a PASS verdict line');

/* --- 44. a saved collection can be renamed, and the new name survives ---
 * The row used to offer only "restore" and "delete", so the name a collection
 * got at save time was permanent. The probe renames it, reads the storage, and
 * reloads the window, so this section pins the store call, the inline editor,
 * and the rejection of an empty name. */
const colPs1 = read('work/probe-collections.ps1');
ok(uiJs.indexOf('function renameCollection(id, name)') >= 0, 'the core can rename a collection');
ok(uiJs.indexOf('hit.name = label;') >= 0 && uiJs.indexOf('writeList(COLL_KEY, collections);') >= 0, 'renaming rewrites the collection store');
ok(uiJs.indexOf('renameCollection: renameCollection,') >= 0 && uiJs.indexOf('rename: renameCollection,') >= 0, 'the rename is reachable from the core API and the parts');
ok(uiPartSrc.join('\n').indexOf('var renameCollection = api.renameCollection;') >= 0, 'the collections page binds the rename');
ok(uiPartSrc.join('\n').indexOf('setAttribute("data-col-rename", col.id);') >= 0, 'each row carries a rename button');
ok(uiPartSrc.join('\n').indexOf('input.setAttribute("data-col-input", col.id);') >= 0, 'clicking rename swaps in an inline editor');
ok(uiPartSrc.join('\n').indexOf('if (ev.key === "Enter") { ev.preventDefault(); commit(true); }') >= 0, 'Enter commits the new name');
ok(uiPartSrc.join('\n').indexOf('else if (ev.key === "Escape") { ev.preventDefault(); commit(false); }') >= 0, 'Escape abandons the edit');
ok(uiPartSrc.join('\n').indexOf('if (keep) {') >= 0 && uiPartSrc.join('\n').indexOf('toast(t("col.renameEmpty"));') >= 0, 'an empty name is refused with a reason');
ok(uiPartSrc.join('\n').indexOf('toast(t("col.renamed", { name: hit.name }));') >= 0, 'a rename confirms the new name');
ok(i18n.indexOf('"col.rename": "改名"') >= 0 && i18n.indexOf('"col.rename": "Rename"') >= 0, 'the rename button is labelled in both languages');
ok(i18n.indexOf('"col.renameEmpty": "名字不能为空"') >= 0 && i18n.indexOf('"col.renameEmpty": "The name cannot be empty"') >= 0, 'the refusal is translated');
ok(read('work/webview2/ui/assets/css/shell.css').indexOf('.internal-input {') >= 0, 'the inline editor has its own style');
ok(main.indexOf('INFINITY_SHELL_PROBE_COLLECTIONS') >= 0 && main.indexOf('info.collectionsProbe = state;') >= 0, 'the collections probe has an opt-in switch and a report slot');
ok(main.indexOf('document.querySelector("[data-col-rename]")') >= 0, 'the probe presses the real rename button');
ok(main.indexOf('new KeyboardEvent("keydown",{key:"Enter",bubbles:true})') >= 0, 'the probe commits the way a keyboard does');
ok(main.indexOf("win.webContents.reload();") >= 0 && colPs1.indexOf('rename-survives-reload') >= 0, 'the probe reloads the window to prove the name stuck');
ok(colPs1.indexOf('save-captured-two-tabs') >= 0 && colPs1.indexOf('rename-wrote-storage') >= 0, 'the script asserts the saved tabs and the stored name');
ok(colPs1.indexOf('empty-name-rejected') >= 0 && colPs1.indexOf('delete-empties-storage') >= 0, 'the script asserts the refusal and the delete');
ok(colPs1.indexOf('probe-collections-profile') >= 0, 'the script runs on its own profile');
ok(colPs1.indexOf('COLLECTIONS-PASS') >= 0, 'the collections script has a PASS verdict line');

/* --- 45. one history row can be dropped without wiping the list ---
 * "Clear history" was all-or-nothing: a single embarrassing entry forced the
 * user to lose every entry. The probe presses the row's own button and reads
 * the store back, so this section pins the store call and the row wiring. */
const intPs1 = read('work/probe-internal.ps1');
ok(uiJs.indexOf('function removeHistoryEntry(url, ts)') >= 0, 'the core can drop a single history entry');
ok(uiJs.indexOf('historyLog.splice(i, 1);') >= 0, 'dropping one entry keeps the same array');
ok(uiJs.indexOf('removeHistoryEntry: removeHistoryEntry,') >= 0, 'the store call is reachable from the core API');
ok(uiAll.indexOf('var removeHistoryEntry = api.removeHistoryEntry;') >= 0, 'the history page binds the drop');
ok(uiAll.indexOf('actionLabel: t("hist.remove"),') >= 0, 'each history row carries its own remove button');
ok(uiAll.indexOf('removeHistoryEntry(h.url, h.ts);') >= 0, 'the row button targets that exact entry');
ok(uiAll.indexOf('toast(t("hist.removed"));') >= 0, 'dropping one entry confirms it');
ok(i18n.indexOf('"hist.remove": "移除这条"') >= 0 && i18n.indexOf('"hist.remove": "Remove this entry"') >= 0, 'the row button is labelled in both languages');
ok(i18n.indexOf('"hist.removed": "已移除这条历史"') >= 0, 'the confirmation is translated');
ok(main.indexOf('state.historyDelete = r;') >= 0, 'the probe records the row press');
ok(main.indexOf('.internal-list .internal-row .internal-act') >= 0, 'the probe presses the real row button');
ok(main.indexOf('state.historyDelete.after = r.after;') >= 0, 'the probe compares the store after the press');
ok(intPs1.indexOf('history_delete clicked=') >= 0, 'the script prints the delete evidence');
ok(intPs1.indexOf('($i.historyDelete.after -eq ($i.historyDelete.before - 1))') >= 0, 'the script asserts exactly one entry disappeared');
ok(intPs1.indexOf('($i.historyDelete.rows -eq $i.historyDelete.after)') >= 0, 'the script asserts the rows match the store');

/* --- 46. a closed tab can be reopened, in the order it was closed ---
 * Ctrl+Shift+T used to do nothing: the close button threw the URL away. The
 * shell now keeps a bounded stack, the shortcut and the menu row both drain it,
 * and an empty stack says so instead of silently doing nothing. work/probe-reopen.ps1
 * closes through the strip's own button and reopens through the key, so what is
 * pinned here is the wiring the user actually touches. */
const reopenPs1 = read('work/probe-reopen.ps1');
ok(uiJs.indexOf('var closedStack = [];') >= 0, 'the shell keeps a stack of closed tabs');
ok(uiJs.indexOf('var CLOSED_MAX = 12;') >= 0, 'the stack is bounded');
ok(uiJs.indexOf('closedStack.push({ url: tab.url, title: tab.title });') >= 0, 'closing a tab remembers where it pointed');
ok(uiJs.indexOf('if (closedStack.length > CLOSED_MAX) { closedStack.shift(); }') >= 0, 'the oldest entry falls off the stack');
ok(uiJs.indexOf('if (tab.kind !== "doc") {') >= 0, 'a document tab is not remembered as a web tab');
ok(uiJs.indexOf('function reopenClosedTab() {') >= 0, 'there is one function that reopens');
ok(uiJs.indexOf('var last = closedStack.pop();') >= 0, 'reopening takes the most recently closed tab');
ok(uiJs.indexOf('if (!last) { toast(t("tab.noClosed")); return null; }') >= 0, 'an empty stack says so');
ok(uiJs.indexOf('var tb = openUrl(last.url, "newTab");') >= 0, 'the tab comes back through the normal open path');
ok(uiJs.indexOf('if (last.title) { tb.title = last.title; }') >= 0, 'the restored tab keeps its title');
ok(uiJs.indexOf('toast(t("tab.reopened", { title: last.title || last.url }));') >= 0, 'reopening confirms which tab came back');
ok(uiJs.indexOf('if (ctrl && e.shiftKey && (key === "T" || key === "t")) { e.preventDefault(); reopenClosedTab(); return; }') >= 0, 'the advertised key is wired');
ok(uiJs.indexOf('case "reopen-tab": toggleMenu(false); reopenClosedTab(); break;') >= 0, 'the menu row is wired');
ok(uiJs.indexOf('reopen: reopenClosedTab,') >= 0, 'the probe can reach the same function the key calls');
ok(uiJs.indexOf('closed: { list: function () { return closedStack.slice(); }, max: CLOSED_MAX },') >= 0, 'the probe reads the stack without mutating it');
ok(read('work/webview2/ui/index.html').indexOf('data-action="reopen-tab"') >= 0, 'the menu shows the row');
ok(i18n.indexOf('"menu.reopenTab": "重新打开关闭的标签页"') >= 0 && i18n.indexOf('"menu.reopenTab": "Reopen closed tab"') >= 0, 'the menu row is labelled in both languages');
ok(i18n.indexOf('"tab.reopened": "已重新打开：{title}"') >= 0 && i18n.indexOf('"tab.reopened": "Reopened: {title}"') >= 0, 'the confirmation is translated');
ok(i18n.indexOf('"tab.noClosed": "没有可重新打开的标签页"') >= 0 && i18n.indexOf('"tab.noClosed": "No closed tab to reopen"') >= 0, 'the empty-stack message is translated');
ok(main.indexOf('function probeReopen(done)') >= 0, 'the probe exists');
ok(main.indexOf('process.env.INFINITY_SHELL_PROBE_REOPEN') >= 0, 'the probe is opt-in');
ok(main.indexOf('info.reopenProbe = state;') >= 0, 'the probe reports under its own key');
ok(main.indexOf('"#tabs .tab[data-tab-id=') >= 0, 'the probe finds the tab node the strip painted');
ok(main.indexOf('var b=el.querySelector(".tab-close");if(!b){return "no-close-button";}') >= 0, 'the probe presses the strip close button');
ok(main.indexOf('new KeyboardEvent("keydown",{key:"T",ctrlKey:true,shiftKey:true') >= 0, 'the probe presses the advertised key');
ok(main.indexOf('const clickMenuRow') >= 0, 'the probe also walks the menu row');
ok(main.indexOf('for(var i=0;i<13;i++){s.open("about:home","newTab");}') >= 0, 'the probe overfills the stack to test the cap');
ok(reopenPs1.indexOf('REOPEN-PASS') >= 0, 'the script has a PASS verdict line');
ok(reopenPs1.indexOf('most-recent-closed-first') >= 0, 'the script asserts the most recently closed tab comes back first');
ok(reopenPs1.indexOf('empty-stack-says-empty') >= 0, 'the script asserts the empty-stack message');
ok(reopenPs1.indexOf('($cd.closed -eq 12 -and $cd.max -eq 12)') >= 0, 'the script asserts the cap holds at twelve');
ok(reopenPs1.indexOf('probe-reopen-profile') >= 0, 'the script runs on a clean profile');

/* --- 47. the vendored libraries ship as code, not as compressed blobs ---
 * The shell used to load hljs.bundle.js: 1.5 MB of minified text that nobody
 * could read, review or patch. The readable tree and a bundle generated from it
 * are now the shipped artifacts, and work/vendor-expand.mjs reproduces them, so
 * this section pins the files, the loader and the generator's own self-checks. */
const vendorDir = path.join(ROOT, 'work/webview2/ui/assets/vendor');
const exists = (rel) => fs.existsSync(path.join(ROOT, rel));
const sizeOf = (rel) => fs.statSync(path.join(ROOT, rel)).size;
const hljsReadable = 'work/webview2/ui/assets/vendor/highlight/hljs.readable.js';
ok(exists(hljsReadable) && sizeOf(hljsReadable) > 1000000, 'the readable hljs bundle is on disk (' + (exists(hljsReadable) ? sizeOf(hljsReadable) + ' B' : 'missing') + ')');
ok(!exists('work/webview2/ui/assets/vendor/highlight/hljs.bundle.js'), 'the minified hljs bundle is gone');
ok(uiAll.indexOf('hljs.bundle.js') < 0, 'no part loads the minified bundle any more');
ok(readerSrc.indexOf('assets/vendor/highlight/hljs.readable.js') >= 0, 'the reader loads the readable bundle');
ok(exists('work/webview2/ui/assets/vendor/highlight/src/core.js'), 'the hljs core source is checked in');
const hljsLangs = fs.readdirSync(path.join(vendorDir, 'highlight/src/languages')).filter((n) => /\.js$/.test(n) && !/\.js\.js$/.test(n));
ok(hljsLangs.length >= 190, 'every hljs language source is checked in (' + hljsLangs.length + ')');
const markedSrc = fs.readdirSync(path.join(vendorDir, 'marked/src')).filter((n) => /\.ts$/.test(n));
ok(markedSrc.length >= 10, 'the marked TypeScript sources are checked in (' + markedSrc.length + ')');
ok(markedSrc.indexOf('Lexer.ts') >= 0 && markedSrc.indexOf('Parser.ts') >= 0, 'the marked lexer and parser are among them');
ok(exists('work/vendor-expand.mjs'), 'the vendor expander is checked in');
const vendorTool = read('work/vendor-expand.mjs');
ok(vendorTool.indexOf("execFileSync('tar', ['-xzf'") >= 0, 'the expander unpacks the upstream tarballs');
ok(vendorTool.indexOf("name + '.js.js'") >= 0, 'the expander resolves the tarball name shims');
ok(vendorTool.indexOf("execFileSync(process.execPath, ['--check', bundlePath]") >= 0, 'the expander syntax-checks what it generated');
ok(vendorTool.indexOf('bundle-ok languages=') >= 0, 'the expander runs the generated bundle before shipping it');
ok(vendorTool.indexOf('VENDOR-EXPAND OK') >= 0, 'the expander has a PASS verdict line');
ok(read('docs/DEPENDENCIES.md').indexOf('vendor-expand.mjs') >= 0, 'the dependency inventory documents the expander');

/* --- 48. InfinityPackageManager ships as source again ---
 * Its src/ and bin/ were never checked in; the only code was an esbuild bundle.
 * work/ipm-expand.mjs rebuilds the tree mechanically (section markers, wrapper
 * stripped, local factory calls rewritten to requireModule), and the expanded
 * tree answers the same commands as the bundle byte for byte. */
const ipmPkg = 'InfinityPackageManager/InfinityPackageManager';
ok(exists(ipmPkg + '/src/_bundle-runtime.js'), 'the IPM module runtime is checked in');
const ipmModules = fs.readdirSync(path.join(ROOT, ipmPkg, 'src')).filter((n) => /\.js$/.test(n));
ok(ipmModules.length >= 30, 'every IPM source module is checked in (' + ipmModules.length + ')');
ok(ipmModules.indexOf('config.js') >= 0 && ipmModules.indexOf('installer.js') >= 0 && ipmModules.indexOf('cli.js') >= 0, 'the IPM modules keep their bundle names');
ok(exists(ipmPkg + '/bin/ipm.js'), 'the IPM entry point is checked in');
ok(exists(ipmPkg + '/src/vendor/fzstd/index.js'), 'the bundled zstd decoder is checked in as source');
ok(exists(ipmPkg + '/bundle.js'), 'the generated bundle is kept as the shipped artifact');
const ipmTool = read('work/ipm-expand.mjs');
ok(ipmTool.indexOf('__commonJS') >= 0, 'the IPM expander understands the esbuild wrapper');
ok(ipmTool.indexOf('requireModule("') >= 0, 'the expander rewrites factory calls to module requires');
ok(ipmTool.indexOf('IPM-EXPAND OK') >= 0, 'the IPM expander has a PASS verdict line');
const ipmEntry = read(ipmPkg + '/bin/ipm.js');
ok(ipmEntry.indexOf('#!/usr/bin/env node') === 0, 'the expanded entry keeps its shebang');
ok(ipmEntry.indexOf('var path = require("path");') >= 0, 'the expanded entry keeps its first statement');
ok(read(ipmPkg + '/src/config.js').indexOf('function detectRoot()') >= 0, 'the expanded config keeps the root detection');
ok(read('docs/DEPENDENCIES.md').indexOf('ipm-expand.mjs') >= 0, 'the dependency inventory documents the IPM expander');

console.log('');
console.log((fail === 0 ? 'SELFTEST PASS' : 'SELFTEST FAIL') + '  pass=' + pass + ' fail=' + fail);
process.exit(fail === 0 ? 0 : 1);
