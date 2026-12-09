/* =====================================================================
 * InfinityViewer - window chrome for the Infinity suite (INC/ITB/IIM/IFM)
 * Runs as a plain classic script: no build step, no ES modules (file:// safe).
 *
 * Host bridge (see README.md):
 *   1. window.__INFINITY_HOST__.postMessage(frame)   custom bridge (CEF / native)
 *   2. window.chrome.webview.postMessage(frame)      WebView2
 *   3. window.parent.postMessage(frame, "*")         inframe host + window.postMessage
 *   4. demo mode                                      built-in demo host + <iframe>
 * ===================================================================== */
(function () {
  "use strict";

  var Icons = window.InfinityIcons;
  var I18n = window.InfinityI18n;
  var t = function (k, p) { return I18n.t(k, p); };

  /* Keep in step with shell/package.json: the About box and the menu print
   * this string, and a stale value is a wrong version shown to the user. */
  var VERSION = "1.0.0";
  var CHANNEL = "infinity-shell";
  var PROTOCOL = CHANNEL + "/1";
  var STORE_KEY = "infinity-shell-state";
  var SEQ = 0;

  /* 每个卡片指向一个真实产品：prefix 就是安装目录里那个 <prefix>_cli.exe。
   * 之前这些卡片打开的是 ui/apps/*.html 里的静态样张，页面上自己写着
   * 「演示内容」——那不是功能，是把占位当交付。 */
  var APPS = [
    { id: "cloud", code: "INC", icon: "cloud", url: "inc://cloud", prefix: "inc", color: "#0f6cbd", nameKey: "app.cloud.name", descKey: "app.cloud.desc" },
    { id: "toolbox", code: "ITB", icon: "toolbox", url: "inc://toolbox", prefix: "int", color: "#7a5af5", nameKey: "app.toolbox.name", descKey: "app.toolbox.desc" },
    { id: "installer", code: "IIM", icon: "installer", url: "inc://installer", prefix: "ipm", color: "#0f8a6a", nameKey: "app.installer.name", descKey: "app.installer.desc" },
    { id: "files", code: "IFM", icon: "files", url: "inc://files", prefix: "ifm", color: "#d97706", nameKey: "app.files.name", descKey: "app.files.desc" }
  ];

  function $(sel, root) { return (root || document).querySelector(sel); }
  function $all(sel, root) { return Array.prototype.slice.call((root || document).querySelectorAll(sel)); }
  function esc(s) {
    return String(s == null ? "" : s).replace(/[&<>"']/g, function (c) {
      return { "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c];
    });
  }
  function icon(name) { return Icons.svg(name); }
  function uid(p) { SEQ += 1; return (p || "id") + "-" + SEQ.toString(36) + Math.random().toString(36).slice(2, 6); }

  /* ------------------------------------------------------------------ *
   * persistent settings
   * ------------------------------------------------------------------ */
  var DEFAULTS = {
    themeMode: "dark",
    locale: "zh-CN",
    sidebar: true,
    acrylic: true,
    restoreSession: true,
    exitAsk: false,
    home: "about:home",
    /* 个人资料只存在本机：没有账号服务器，也不该假装有。 */
    profile: { name: "", color: "blue" },
    favorites: APPS.map(function (a) { return { labelKey: a.nameKey, label: "", url: a.url, code: a.code, color: a.color }; })
  };
  var settings = JSON.parse(JSON.stringify(DEFAULTS));

  /* 真正的搜索：地址栏里不像网址的输入直接送到搜索引擎，而不是弹一张
   * "演示模式不联网"的卡片。Bing 的 URL 形式稳定、不需要 API key，且在
   * 受限网络下也能解析；换成别的引擎只改这一行。 */
  var SEARCH_BASE = "https://www.bing.com/search?q=";

  /* 能不能真的渲染外部网页取决于宿主：Electron 有 <webview>，WebView2 宿主
   * 和纯 iframe 演示模式没有。没有的时候保留原来的占位页，不假装能打开。 */
  function canWebview() {
    if (host.kind === "demo") { return false; }
    try { return typeof document.createElement("webview").getURL === "function"; } catch (e) { return false; }
  }

  function loadSettings() {
    try {
      var raw = localStorage.getItem(STORE_KEY);
      if (raw) {
        var parsed = JSON.parse(raw);
        Object.keys(DEFAULTS).forEach(function (k) { if (parsed[k] !== undefined) { settings[k] = parsed[k]; } });
      }
    } catch (e) { /* file:// may block storage */ }
  }
  function saveSettings() {
    try { localStorage.setItem(STORE_KEY, JSON.stringify(settings)); } catch (e) { /* ignore */ }
  }

  /* ------------------------------------------------------------------ *
   * history / collections
   *   和设置分开放：这两个每次导航都写，而且「清空历史」不该顺手清掉设置。
   *   只记真的去过的地方（about:/search:/inc:// 都不算），否则历史页全是
   *   自己造的内页。
   * ------------------------------------------------------------------ */
  var HISTORY_KEY = "infinity.history.v1";
  var COLL_KEY = "infinity.collections.v1";
  var HISTORY_MAX = 500;

  function readList(key) {
    try {
      var raw = localStorage.getItem(key);
      var arr = raw ? JSON.parse(raw) : [];
      return Array.isArray(arr) ? arr : [];
    } catch (e) { return []; }
  }
  function writeList(key, arr) {
    try { localStorage.setItem(key, JSON.stringify(arr)); } catch (e) { /* file:// may block storage */ }
  }

  var historyLog = readList(HISTORY_KEY);
  var collections = readList(COLL_KEY);

  function recordHistory(url, title) {
    if (!url || /^(about:|search:|inc:\/\/|data:|blob:)/i.test(url)) { return; }
    var last = historyLog[0];
    if (last && last.url === url) {
      last.ts = Date.now();
      if (title) { last.title = title; }
      writeList(HISTORY_KEY, historyLog);
      return;
    }
    historyLog.unshift({ url: url, title: title || hostOf(url), ts: Date.now() });
    if (historyLog.length > HISTORY_MAX) { historyLog.length = HISTORY_MAX; }
    writeList(HISTORY_KEY, historyLog);
  }
  function removeHistoryEntry(url, ts) {
    for (var i = historyLog.length - 1; i >= 0; i--) {
      if (historyLog[i].url === url && (ts === undefined || historyLog[i].ts === ts)) {
        historyLog.splice(i, 1);
        break;
      }
    }
    writeList(HISTORY_KEY, historyLog);
    state.tabs.forEach(function (tb) { if (tb.kind === "history") { renderView(tb); } });
  }
  function clearHistory() {
    /* clear in place: the pages part holds this array */
    historyLog.length = 0;
    writeList(HISTORY_KEY, historyLog);
    state.tabs.forEach(function (tb) { if (tb.kind === "history") { renderView(tb); } });
  }
  function saveCollection(name) {
    var tabs = state.tabs
      .filter(function (tb) { return !/^about:/i.test(tb.url); })
      .map(function (tb) { return { url: tb.url, title: tb.title }; });
    if (!tabs.length) { return null; }
    var label = String(name || "").trim();
    if (!label) {
      try { label = new Date().toLocaleString(settings.locale); } catch (e) { label = new Date().toISOString(); }
    }
    var col = { id: uid("col"), name: label, ts: Date.now(), tabs: tabs };
    collections.unshift(col);
    writeList(COLL_KEY, collections);
    state.tabs.forEach(function (tb) { if (tb.kind === "collections") { renderView(tb); } });
    return col;
  }
  function renameCollection(id, name) {
    var label = String(name || "").trim();
    if (!label) { return null; }
    var hit = null;
    for (var i = 0; i < collections.length; i++) { if (collections[i].id === id) { hit = collections[i]; } }
    if (!hit) { return null; }
    hit.name = label;
    writeList(COLL_KEY, collections);
    state.tabs.forEach(function (tb) { if (tb.kind === "collections") { renderView(tb); } });
    return hit;
  }
  function removeCollection(id) {
    for (var ci = collections.length - 1; ci >= 0; ci--) {
      if (collections[ci].id === id) { collections.splice(ci, 1); }
    }
    writeList(COLL_KEY, collections);
    state.tabs.forEach(function (tb) { if (tb.kind === "collections") { renderView(tb); } });
  }
  function restoreCollection(id) {
    var col = null;
    for (var i = 0; i < collections.length; i++) { if (collections[i].id === id) { col = collections[i]; } }
    if (!col) { return 0; }
    col.tabs.forEach(function (tb, index) {
      if (index === 0) { openUrl(tb.url, "current"); } else { openUrl(tb.url, "newTab"); }
    });
    return col.tabs.length;
  }

  /* ------------------------------------------------------------------ *
   * host bridge
   * ------------------------------------------------------------------ */
  var host = { kind: "demo", api: "null", info: null, forced: null };

  function detectHost() {
    var forced = document.documentElement.dataset.hostforce;
    host.forced = forced || null;
    if (forced === "demo") { host.kind = "demo"; host.api = "demo://iframe"; return; }
    if (window.__INFINITY_HOST__ && typeof window.__INFINITY_HOST__.postMessage === "function") {
      host.kind = "bridge"; host.api = "window.__INFINITY_HOST__.postMessage"; return;
    }
    if (window.chrome && window.chrome.webview && typeof window.chrome.webview.postMessage === "function") {
      host.kind = "webview2"; host.api = "window.chrome.webview.postMessage"; return;
    }
    if (forced === "cef" || forced === "host" || forced === "1" || forced === "true" || forced === "yes") {
      host.kind = "cef"; host.api = "window.parent.postMessage"; return;
    }
    host.kind = "demo"; host.api = "demo://iframe";
  }

  var Log = { items: [], max: 300, listeners: [] };
  function logFrame(dir, type, payload, meta) {
    var entry = { dir: dir, type: type, payload: payload || {}, ts: Date.now(), meta: meta || "" };
    Log.items.push(entry);
    if (Log.items.length > Log.max) { Log.items.shift(); }
    Log.listeners.forEach(function (fn) { fn(entry); });
  }

  function send(type, payload) {
    var frame = { channel: CHANNEL, v: 1, dir: "to-host", type: type, payload: payload || {}, ts: Date.now(), id: uid("sh") };
    logFrame("to-host", type, frame.payload);
    try {
      if (host.kind === "webview2" && window.chrome && window.chrome.webview) {
        window.chrome.webview.postMessage(frame);
      } else if (host.kind === "bridge" && window.__INFINITY_HOST__) {
        window.__INFINITY_HOST__.postMessage(frame);
      } else if (host.kind === "cef") {
        if (window.parent && window.parent !== window) { window.parent.postMessage(frame, "*"); }
        window.postMessage(frame, "*");
      }
    } catch (e) { logFrame("error", "shell.error", { message: String(e) }); }
    if (host.kind === "demo") { demoHost.handle(frame); }
    return frame;
  }

  function hostEmit(type, payload) {
    onHostFrame({ channel: CHANNEL, v: 1, dir: "to-shell", type: type, payload: payload || {}, ts: Date.now(), id: uid("host") });
  }

  function onHostFrame(frame) {
    if (!frame || frame.channel !== CHANNEL || frame.dir !== "to-shell") { return; }
    logFrame("to-shell", frame.type, frame.payload, frame.id || "");
    handleHostMessage(frame.type, frame.payload || {});
  }

  function wireHostListeners() {
    if (window.chrome && window.chrome.webview && typeof window.chrome.webview.addEventListener === "function") {
      window.chrome.webview.addEventListener("message", function (e) { onHostFrame(e.data); });
    }
    window.addEventListener("message", function (e) { onHostFrame(e.data); });
    document.addEventListener("infinity-shell-host", function (e) { onHostFrame(e.detail); });
  }

  /* Built-in demo host: echoes the protocol so the shell works with no host. */
  var demoHost = {
    handle: function (frame) {
      var p = frame.payload || {};
      var delay = 30 + Math.round(Math.random() * 50);
      window.setTimeout(function () {
        switch (frame.type) {
          case "shell.ready":
            hostEmit("host.info", {
              host: "demo", engine: "Chromium Trim (demo runtime)", runtime: "iframe",
              protocol: PROTOCOL, shell: VERSION, ua: navigator.userAgent
            });
            break;
          case "shell.open":
          case "shell.navigate": {
            var tab = p.tabId ? tabById(p.tabId) : activeTab();
            if (tab && !p.tabId) { /* keep local tab */ }
            if (tab) {
              hostEmit("host.tab-update", {
                tabId: tab.id, url: p.url, title: titleFor(p.url), kind: kindFor(p.url), loading: false
              });
            }
            break;
          }
          case "shell.command":
            hostEmit("host.command-result", { name: p.name, ok: false, reason: "demo host implements no native command", demo: true });
            break;
          case "shell.search":
            hostEmit("host.search-result", { query: p.query, provider: "infinity-demo", results: [] });
            break;
          case "shell.content-rect":
            break;
          case "shell.openfile":
          case "shell.readfile":
            /* No file system behind the demo host: say so instead of leaving
             * the reader tab on "reading…" forever. */
            hostEmit("host.doc", { path: p.path || "", canceled: false, error: "no-host" });
            break;
          case "shell.copy":
            hostEmit("host.copy", { ok: false, error: "no-host" });
            break;
          default:
            hostEmit("host.ack", { of: frame.type, id: frame.id });
            break;
        }
      }, delay);
    }
  };

  /* ------------------------------------------------------------------ *
   * tabs / navigation model
   * ------------------------------------------------------------------ */
  /* Closed tabs, newest last. Ctrl+Shift+T walks back through this stack so a
   * mis-clicked close is not a lost page; document tabs are excluded because
   * they reopen from disk through the file picker. */
  var closedStack = [];
  var CLOSED_MAX = 12;
  var state = {
    tabs: [],
    activeTab: null,
    /* prefix -> 已经起来的本地产品地址；pending 防止一次点击发两遍请求。 */
    appUrls: {},
    appPending: {},
    appErrors: {},
    /* prefix -> {name, url, installed}，由宿主在启动后报一次。 */
    apps: {},
    renderIframe: false,
    menuOpen: false,
    devtoolsOpen: false,
    devtoolsTab: "protocol",
    /* 宿主打开的 DevTools 是否开着、开在哪一层（webview / shell）。 */
    devtoolsHost: null,
    devtoolsHostOpen: false,
    dialog: null
  };

  var els = {};
  var viewsEl;

  function activeTab() { return tabById(state.activeTab); }
  function tabById(id) {
    for (var i = 0; i < state.tabs.length; i++) { if (state.tabs[i].id === id) { return state.tabs[i]; } }
    return null;
  }
  function appById(id) {
    for (var i = 0; i < APPS.length; i++) { if (APPS[i].id === id) { return APPS[i]; } }
    return null;
  }
  /* The About dialog lists products, and listing one the host says is not
   * installed is the same kind of lie as printing a version that is not the
   * package's. Before the host answers, the static list stands in. */
  function installedAppCodes() {
    var live = state.apps || {};
    if (!Object.keys(live).length) { return APPS.map(function (a) { return a.code; }).join(" · "); }
    var codes = APPS.filter(function (a) { return live[a.prefix] && live[a.prefix].installed; })
      .map(function (a) { return a.code; });
    return codes.length ? codes.join(" · ") : "—";
  }
  function appFromUrl(u) {
    var m = /^inc:\/\/([^/?#]+)/i.exec(String(u || ""));
    if (!m) { return null; }
    var tok = m[1].toLowerCase();
    if (tok === "cloud" || tok === "inc" || tok === "infinity-cloud") { return appById("cloud"); }
    if (tok === "toolbox" || tok === "itb" || tok === "tools") { return appById("toolbox"); }
    if (tok === "installer" || tok === "iim" || tok === "manager" || tok === "installer-manager") { return appById("installer"); }
    if (tok === "files" || tok === "ifm" || tok === "filemanager" || tok === "file-manager") { return appById("files"); }
    return null;
  }
  function hostOf(u) {
    var m = /^[a-z][a-z0-9+.-]*:\/\/([^/?#]+)/i.exec(String(u || ""));
    if (m) { return m[1]; }
    if (/^file:/i.test(u)) { var parts = String(u).split("/"); return parts[parts.length - 1] || "local file"; }
    return String(u || "");
  }
  function titleFor(u) {
    var app = appFromUrl(u);
    if (app) { return t(app.nameKey); }
    if (/^about:home$/i.test(u)) { return t("menu.newTab"); }
    if (/^about:history$/i.test(u)) { return t("hist.title"); }
    if (/^about:favorites$/i.test(u)) { return t("fav.title"); }
    if (/^about:collections$/i.test(u)) { return t("col.title"); }
    if (/^about:profile$/i.test(u)) { return t("pf.title"); }
    if (/^about:extensions$/i.test(u)) { return t("ext.title"); }
    if (/^search:/i.test(u)) { return t("search.title"); }
    return hostOf(u);
  }
  function kindFor(u) {
    if (/^about:home$/i.test(u)) { return "ntp"; }
    if (/^about:history$/i.test(u)) { return "history"; }
    if (/^about:favorites$/i.test(u)) { return "favorites"; }
    if (/^about:collections$/i.test(u)) { return "collections"; }
    if (/^about:profile$/i.test(u)) { return "profile"; }
    if (/^about:extensions$/i.test(u)) { return "extensions"; }
    if (appFromUrl(u)) { return "app"; }
    if (/^https?:/i.test(u)) { return "web"; }
    if (/^search:/i.test(u)) { return "search"; }
    if (/^inc:\/\//i.test(u)) { return "error"; }
    return "page";
  }

  function resolveTarget(input) {
    var s = String(input == null ? "" : input).trim();
    if (!s) { return { url: "about:home", kind: "ntp" }; }
    if (/^(about:home|about:newtab|edge:\/\/newtab|infinity:\/\/home)$/i.test(s)) { return { url: "about:home", kind: "ntp" }; }
    if (/^about:(history|favorites|collections|profile|extensions)$/i.test(s)) {
      var inner = s.toLowerCase().split(":")[1];
      return { url: "about:" + inner, kind: inner };
    }
    var app = appFromUrl(s);
    if (app) { return { url: app.url, kind: "app", appId: app.id }; }
    if (/^inc:\/\//i.test(s)) { return { url: s, kind: "error" }; }
    if (/^[a-z][a-z0-9+.-]*:\/\//i.test(s) || /^(file|data|blob):/i.test(s)) {
      return { url: s, kind: /^https?:/i.test(s) ? "web" : "page", frameUrl: s };
    }
    if (/^[\w-]+(\.[\w-]+)+(?::\d+)?([/?#].*)?$/.test(s)) {
      return { url: "https://" + s, kind: "web", frameUrl: "https://" + s };
    }
    if (canWebview()) {
      var searchUrl = SEARCH_BASE + encodeURIComponent(s);
      return { url: searchUrl, kind: "web", frameUrl: searchUrl, query: s };
    }
    return { url: "search:" + encodeURIComponent(s), kind: "search", query: s };
  }

  function frameUrlFor(tab) {
    var app = appFromUrl(tab.url);
    if (app) {
      var live = state.appUrls[app.prefix];
      if (live) { return live + "?embed=1&theme=" + effectiveTheme() + "&locale=" + encodeURIComponent(settings.locale); }
      return "";
    }
    if (tab.frameUrl) { return tab.frameUrl; }
    return tab.url;
  }

  function newTab(url, opts) {
    opts = opts || {};
    var target = resolveTarget(url || "about:home");
    var tab = {
      id: uid("tab"),
      url: target.url,
      kind: target.kind,
      frameUrl: target.frameUrl || null,
      appId: target.appId || null,
      query: target.query || null,
      title: opts.title || titleFor(target.url),
      loading: false,
      audio: false,
      view: null,
      history: [target.url],
      historyIndex: 0
    };
    state.tabs.push(tab);
    if (opts.activate !== false) { state.activeTab = tab.id; }
    renderTabs({ instant: !!opts.instant });
    if (opts.activate !== false) { showTab(tab.id); } else { renderSidebar(); }
    return tab;
  }

  function closeTab(id) {
    var idx = -1;
    for (var i = 0; i < state.tabs.length; i++) { if (state.tabs[i].id === id) { idx = i; } }
    if (idx < 0) { return; }
    var prevRects = TabAnim.measure();          // boxes before the strip reflows
    var node = TabAnim.nodeFor(id);
    var tab = state.tabs[idx];
    if (tab.kind !== "doc") {
      closedStack.push({ url: tab.url, title: tab.title });
      if (closedStack.length > CLOSED_MAX) { closedStack.shift(); }
    }
    if (tab.view && tab.view.parentNode) { tab.view.parentNode.removeChild(tab.view); }
    state.tabs.splice(idx, 1);
    if (node) { TabAnim.exit(node); }           // collapse + fade, removes itself
    if (state.tabs.length === 0) { newTab("about:home"); return; }
    if (state.activeTab === id) {
      var next = state.tabs[Math.min(idx, state.tabs.length - 1)];
      state.activeTab = next.id;
      revealView(next);
      send("shell.activate-tab", { tabId: next.id, url: next.url });
    }
    renderTabs({ prevRects: prevRects });       // FLIP: remaining tabs slide
    renderSidebar();
    syncOmnibox();
    updateNavButtons();
  }

  function reopenClosedTab() {
    var last = closedStack.pop();
    if (!last) { toast(t("tab.noClosed")); return null; }
    var tb = openUrl(last.url, "newTab");
    if (last.title) { tb.title = last.title; }
    toast(t("tab.reopened", { title: last.title || last.url }));
    return last.url;
  }

  function revealView(tab) {
    state.tabs.forEach(function (tb) { if (tb.view) { tb.view.hidden = tb.id !== tab.id; } });
    if (!tab.view) { renderView(tab); }
    tab.view.hidden = false;
    tab.view.classList.remove("view-enter");
    void tab.view.offsetWidth;
    tab.view.classList.add("view-enter");
    window.clearTimeout(tab.view._vt);
    tab.view._vt = window.setTimeout(function () { tab.view.classList.remove("view-enter"); }, 300);
  }

  function showTab(id) {
    var tab = tabById(id);
    if (!tab) { return; }
    state.activeTab = id;
    revealView(tab);
    renderTabs();
    renderSidebar();
    syncOmnibox();
    updateNavButtons();
    send("shell.activate-tab", { tabId: id, url: tab.url });
  }

  function navigate(tab, input, opts) {
    opts = opts || {};
    if (!tab) { return; }
    var target = resolveTarget(input);
    tab.url = target.url;
    tab.kind = target.kind;
    tab.frameUrl = target.frameUrl || null;
    tab.appId = target.appId || null;
    tab.query = target.query || null;
    tab.title = opts.title || titleFor(target.url);
    if (opts.push !== false) {
      tab.history = tab.history.slice(0, tab.historyIndex + 1);
      tab.history.push(target.url);
      tab.historyIndex = tab.history.length - 1;
    }
    setLoading(tab, true);
    recordHistory(tab.url, tab.title);
    renderView(tab);
    renderTabs();
    renderSidebar();
    if (tab.id === state.activeTab) { syncOmnibox(); updateNavButtons(); }
    send(opts.external === false ? "shell.navigate-local" : (opts.disposition === "newTab" ? "shell.open" : "shell.navigate"), {
      tabId: tab.id, url: tab.url, kind: tab.kind, title: tab.title, disposition: opts.disposition || "current"
    });
    window.setTimeout(function () { setLoading(tab, false); }, 420);
  }

  function setLoading(tab, loading) {
    tab.loading = !!loading;
    if (els.loadbar) { els.loadbar.hidden = !loading; }
    renderTabs();
  }

  function goBack(tab) {
    if (!tab || tab.historyIndex <= 0) { return; }
    tab.historyIndex -= 1;
    navigate(tab, tab.history[tab.historyIndex], { push: false });
    send("shell.back", { tabId: tab.id, url: tab.url });
  }
  function goForward(tab) {
    if (!tab || tab.historyIndex >= tab.history.length - 1) { return; }
    tab.historyIndex += 1;
    navigate(tab, tab.history[tab.historyIndex], { push: false });
    send("shell.forward", { tabId: tab.id, url: tab.url });
  }
  function reload(tab) {
    if (!tab) { return; }
    setLoading(tab, true);
    var guest = tab.view ? tab.view.querySelector("webview") : null;
    var frame = tab.view ? tab.view.querySelector("iframe") : null;
    if (guest) { try { guest.reload(); } catch (e) { renderView(tab); } }
    else if (frame) { try { frame.contentWindow.location.reload(); } catch (e) { frame.src = frameUrlFor(tab); } }
    else { renderView(tab); }
    send("shell.reload", { tabId: tab.id, url: tab.url });
    window.setTimeout(function () { setLoading(tab, false); }, 480);
  }
  function goHome() {
    var tab = activeTab();
    if (tab) { navigate(tab, settings.home); }
  }

  /* ------------------------------------------------------------------ *
   * rendering
   * ------------------------------------------------------------------ */

  /* Tab strip animation engine. renderTabs() below reconciles DOM nodes
   * (reuses them instead of rebuilding the strip) so enter / exit / FLIP
   * shift / sliding indicator / drag-sort transitions can actually run.
   * Timings live in the CSS variables --anim-* (shell.css). */
  var TabAnim = (function () {
    var indicator = null;
    var suppressClick = false;

    function tabNodes() {
      return $all(".tab", els.tabs).filter(function (n) { return !n.classList.contains("exit"); });
    }
    function nodeFor(id) {
      var found = null;
      $all(".tab", els.tabs).forEach(function (n) { if (n.dataset.tabId === id) { found = n; } });
      return found;
    }
    function measure() {
      var out = {};
      tabNodes().forEach(function (n) { out[n.dataset.tabId] = n.getBoundingClientRect(); });
      return out;
    }
    /* FLIP: put every reused node back at its old spot, then transition home. */
    function flip(nodes, prev) {
      if (!prev) { return; }
      var moved = [];
      nodes.forEach(function (n) {
        if (n.classList.contains("dragging")) { return; }
        var p = prev[n.dataset.tabId];
        if (!p) { return; }
        var r = n.getBoundingClientRect();
        var dx = p.left - r.left, dy = p.top - r.top;
        if (Math.abs(dx) < .5 && Math.abs(dy) < .5) { return; }
        n.style.transition = "none";
        n.style.transform = "translate3d(" + dx + "px," + dy + "px,0)";
        void n.offsetWidth;
        n.classList.add("flip");
        n.style.transition = "";
        n.style.transform = "";
        moved.push(n);
      });
      if (!moved.length) { return; }
      window.setTimeout(function () {
        moved.forEach(function (n) { n.classList.remove("flip"); });
      }, 340);
    }
    function enter(node) {
      node.classList.remove("flip");
      node.classList.add("enter");
      var done = function () { node.classList.remove("enter"); node.removeEventListener("animationend", done); };
      node.addEventListener("animationend", done);
      window.setTimeout(done, 700);
    }
    /* Pin the closing tab out of flow at its current box, then collapse it. */
    function exit(node) {
      var r = node.getBoundingClientRect();
      var pr = els.tabs.getBoundingClientRect();
      node.style.setProperty("--exit-w", Math.max(0, r.width) + "px");
      node.style.position = "absolute";
      node.style.left = (r.left - pr.left) + "px";
      node.style.top = (r.top - pr.top) + "px";
      node.style.width = Math.max(0, r.width) + "px";
      node.style.height = Math.max(0, r.height) + "px";
      node.style.flex = "0 0 auto";
      node.style.minWidth = "0";
      node.style.maxWidth = "none";
      node.style.margin = "0";
      node.style.zIndex = "3";
      node.classList.remove("active");
      node.classList.add("exit");
      var finish = function () {
        node.removeEventListener("animationend", finish);
        if (node.parentNode) { node.parentNode.removeChild(node); }
        TabAnim.updateIndicator(state.activeTab);
      };
      node.addEventListener("animationend", finish);
      window.setTimeout(finish, 600);
    }
    /* Sliding active-tab highlight bar: transform + width transition. */
    function updateIndicator(activeId) {
      if (indicator && indicator.parentNode !== els.tabs) { indicator = null; }
      if (!indicator) {
        indicator = document.getElementById("tabIndicator");
        if (!indicator) {
          indicator = document.createElement("span");
          indicator.id = "tabIndicator";
          indicator.className = "tab-indicator";
          indicator.setAttribute("aria-hidden", "true");
        }
        els.tabs.appendChild(indicator);
      }
      var node = nodeFor(activeId);
      if (!node) { indicator.style.opacity = "0"; return; }
      var r = node.getBoundingClientRect();
      var pr = els.tabs.getBoundingClientRect();
      var x = r.left - pr.left + 10;
      var w = Math.max(0, r.width - 20);
      if (!indicator.dataset.ready) {
        indicator.style.transition = "none";
        indicator.style.width = w + "px";
        indicator.style.transform = "translate3d(" + x + "px,0,0)";
        void indicator.offsetWidth;
        indicator.style.transition = "";
        indicator.dataset.ready = "1";
      } else {
        indicator.style.width = w + "px";
        indicator.style.transform = "translate3d(" + x + "px,0,0)";
      }
      indicator.style.top = (r.top - pr.top + 1) + "px";
      indicator.style.opacity = "1";
      indicator.dataset.x = String(Math.round(x));
    }
    return {
      tabNodes: tabNodes, nodeFor: nodeFor, measure: measure, flip: flip,
      enter: enter, exit: exit, updateIndicator: updateIndicator,
      suppressClick: function () { suppressClick = true; },
      consumeClickSuppress: function () { var s = suppressClick; suppressClick = false; return s; }
    };
  })();

  function updateTabNode(node, tab) {
    var active = tab.id === state.activeTab;
    node.classList.toggle("active", active);
    node.setAttribute("aria-selected", active ? "true" : "false");
    var fav = node.querySelector(".tab-fav");
    var sig = faviconHtml(tab, 16);
    if (fav.getAttribute("data-sig") !== sig) { fav.setAttribute("data-sig", sig); fav.innerHTML = sig; }
    var titleText = tab.title || titleFor(tab.url);
    var titleEl = node.querySelector(".tab-title");
    if (titleEl.textContent !== titleText) { titleEl.textContent = titleText; }
    node.title = titleText + "\n" + tab.url;
    node.classList.toggle("loading", !!tab.loading);
    var close = node.querySelector(".tab-close");
    if (!close.dataset.bound) { close.dataset.bound = "1"; close.setAttribute("title", t("tab.close")); }
  }

  function renderTabs(opts) {
    opts = opts || {};
    if (!els.tabs) { return; }
    var tpl = $("#tpl-tab");
    var existing = $all(".tab", els.tabs);
    var byId = {};
    existing.forEach(function (n) { if (!n.classList.contains("exit")) { byId[n.dataset.tabId] = n; } });
    var created = [];
    var order = [];
    state.tabs.forEach(function (tab) {
      var node = byId[tab.id];
      if (!node) {
        node = tpl.content.firstElementChild.cloneNode(true);
        node.dataset.tabId = tab.id;
        created.push(node);
      }
      updateTabNode(node, tab);
      order.push(node);
    });
    var wanted = {};
    order.forEach(function (n) { wanted[n.dataset.tabId] = true; });
    existing.forEach(function (n) {
      if (wanted[n.dataset.tabId] || n.classList.contains("exit")) { return; }
      if (opts.instantExit) { if (n.parentNode) { n.parentNode.removeChild(n); } }
      else { TabAnim.exit(n); }
    });
    order.forEach(function (n) { els.tabs.appendChild(n); });
    Icons.hydrate(els.tabs);
    if (created.length && !opts.instant) { created.forEach(function (n) { TabAnim.enter(n); }); }
    TabAnim.flip(order, opts.prevRects);
    TabAnim.updateIndicator(state.activeTab);
    if (opts.after) { opts.after(); }
  }

  function faviconHtml(tab, size) {
    var app = appFromUrl(tab.url);
    if (app) {
      return '<span class="fav-tile" style="--c:' + esc(app.color) + ';width:' + size + "px;height:" + size + 'px">' + esc(app.code) + "</span>";
    }
    if (tab.kind === "ntp") { return icon("sparkle"); }
    if (tab.kind === "search") { return icon("search"); }
    if (tab.kind === "web") { return icon("lock"); }
    return icon("globe");
  }

  function buildNtp(tab) {
    var node = $("#tpl-ntp").content.firstElementChild.cloneNode(true);
    var hour = new Date().getHours();
    var greeting = hour < 12 ? "ntp.greetingMorning" : (hour < 18 ? "ntp.greetingAfternoon" : "ntp.greetingEvening");
    $(".ntp-greeting", node).textContent = t(greeting);
    try {
      $(".ntp-date", node).textContent = new Intl.DateTimeFormat(settings.locale, {
        year: "numeric", month: "long", day: "numeric", weekday: "long"
      }).format(new Date());
    } catch (e) { $(".ntp-date", node).textContent = new Date().toLocaleDateString(); }

    $(".ntp-host-pill", node).textContent = host.kind === "demo" ? t("status.demo") : t("status.host");
    $(".ntp-host-pill", node).classList.toggle("live", host.kind !== "demo");
    /* The engine label is read by people, not by the bridge: printing
     * host.api put the literal "window.__INFINITY_HOST__.postMessage" in the
     * new-tab footer. The API name stays available as a tooltip. */
    var engine = $(".ntp-engine", node);
    engine.textContent = host.kind === "demo" ? "Chromium Trim · iframe" : "Chromium Trim";
    engine.title = host.api || host.kind;

    var grid = $(".app-grid", node);
    APPS.forEach(function (app) {
      var card = document.createElement("button");
      card.type = "button";
      card.className = "app-card";
      card.style.setProperty("--c", app.color);
      card.innerHTML =
        '<span class="app-card-tile">' + esc(app.code) + "</span>" +
        '<span class="app-card-body">' +
          '<span class="app-card-name">' + esc(t(app.nameKey)) + "</span>" +
          '<span class="app-card-sub">' + esc(app.code) + " \u00b7 " +
            (state.apps[app.prefix] && state.apps[app.prefix].installed === false
              ? esc(t("app.notInstalled"))
              : esc(app.url)) + "</span>" +
          '<span class="app-card-desc">' + esc(t(app.descKey)) + "</span>" +
          '<span class="app-card-open">' + esc(t("app.open")) + icon("chevron-right") + "</span>" +
        "</span>";
      card.addEventListener("click", function () { openUrl(app.url, "current"); });
      grid.appendChild(card);
    });

    var favRow = $(".fav-row", node);
    settings.favorites.forEach(function (fav) {
      var chip = document.createElement("button");
      chip.type = "button";
      chip.className = "fav-chip";
      chip.innerHTML = (fav.code
        ? '<span class="fav-tile" style="--c:' + esc(fav.color || "#0f6cbd") + '">' + esc(fav.code) + "</span>"
        : icon("globe")) + "<span>" + esc(fav.labelKey ? t(fav.labelKey) : fav.label || hostOf(fav.url)) + "</span>";
      chip.addEventListener("click", function () { openUrl(fav.url, "current"); });
      favRow.appendChild(chip);
    });
    var add = $(".ntp-add-fav", node);
    if (add) { add.addEventListener("click", function () { toggleFavorite(); }); }

    var form = $(".ntp-search", node);
    form.addEventListener("submit", function (e) {
      e.preventDefault();
      var q = $(".ntp-search-input", node).value;
      if (q && q.trim()) { navigate(tab, q.trim()); }
    });

    Icons.hydrate(node);
    return node;
  }

  /* 外部网页用 <webview>：真实的浏览器进程、自己的网络栈和 cookie 罐，页面
   * 里的 window.open 被宿主拒掉，下载由 will-download 交给内置下载器。
   * 本地产品页仍然走 iframe——同机同源，没必要多开一个进程。 */
  function buildWebview(tab) {
    var wrap = document.createElement("div");
    wrap.style.cssText = "flex:1 1 auto;display:flex;min-width:0";
    var v = document.createElement("webview");
    v.className = "webview";
    v.setAttribute("title", tab.title || "");
    v.setAttribute("src", frameUrlFor(tab));
    v.addEventListener("did-start-loading", function () { setLoading(tab, true); });
    v.addEventListener("did-stop-loading", function () { setLoading(tab, false); });
    v.addEventListener("page-title-updated", function (e) {
      if (e && e.title) { tab.title = e.title; recordHistory(tab.url, e.title); renderTabs(); renderSidebar(); }
    });
    v.addEventListener("did-navigate", function (e) {
      if (!e || !e.url) { return; }
      tab.url = e.url;
      tab.frameUrl = e.url;
      recordHistory(e.url, tab.title);
      if (tab.id === state.activeTab) { syncOmnibox(); }
      renderTabs();
    });
    v.addEventListener("did-fail-load", function (e) {
      /* -3 是被新导航打断，不是失败。 */
      if (!e || e.errorCode === -3 || e.isMainFrame === false) { return; }
      setLoading(tab, false);
      tab.kind = "error";
      tab.errorText = (e.errorDescription || "load failed") + " (" + e.errorCode + ")";
      renderView(tab);
      renderTabs();
    });
    wrap.appendChild(v);
    return wrap;
  }

  function buildFrame(tab) {
    if (tab.kind === "web" && canWebview()) { return buildWebview(tab); }
    var wrap = document.createElement("div");
    wrap.style.cssText = "flex:1 1 auto;display:flex;min-width:0";
    var f = document.createElement("iframe");
    f.setAttribute("referrerpolicy", "no-referrer");
    f.setAttribute("title", tab.title || "");
    f.src = frameUrlFor(tab);
    wrap.appendChild(f);
    return wrap;
  }

  /* 应用卡片打开的是真产品：先问宿主能不能把它起起来，起来了就嵌它的页面，
   * 起不来就把原因写在卡片上（没安装 / 启动失败）并给一个重试。以前这里
   * 嵌的是 ui/apps/*.html 的静态样张，页面自己写着「演示内容」。 */
  function requestApp(app) {
    if (!app || !app.prefix || state.appPending[app.prefix]) { return; }
    state.appPending[app.prefix] = true;
    delete state.appErrors[app.prefix];
    send("viewer.app", { app: app.prefix });
  }

  function buildAppView(tab) {
    var app = appById(tab.appId) || appFromUrl(tab.url);
    var live = app ? state.appUrls[app.prefix] : "";
    if (live) { return canWebview() ? buildWebview(tab) : buildFrame(tab); }
    var wrap = document.createElement("div");
    wrap.className = "interstitial";
    var name = app ? t(app.nameKey) : tab.url;
    var pending = app && state.appPending[app.prefix];
    var failed = app && state.appErrors[app.prefix];
    var line = failed ? (t("app.failed") + ": " + failed) : (pending ? t("app.launching") : t("app.starting"));
    wrap.innerHTML =
      '<div class="int-card">' +
        "<h2>" + esc(name) + "</h2>" +
        '<div class="int-url">' + esc(line) + "</div>" +
        "<p>" + esc(failed ? t("app.failedHint") : t("app.launchHint")) + "</p>" +
        '<div class="int-actions">' +
          '<button class="btn primary" data-act="retry">' + esc(t("app.retry")) + "</button>" +
          '<button class="btn" data-act="home">' + esc(t("error.back")) + "</button>" +
        "</div>" +
      "</div>";
    wrap.querySelector('[data-act="retry"]').addEventListener("click", function () { requestApp(app); });
    wrap.querySelector('[data-act="home"]').addEventListener("click", function () { navigate(tab, "about:home"); });
    if (app && !pending && !failed) { requestApp(app); }
    return wrap;
  }

  function buildInterstitial(tab) {
    var wrap = document.createElement("div");
    wrap.className = "interstitial";
    var isSearch = tab.kind === "search";
    var isError = tab.kind === "error";
    var title = isSearch ? t("search.title") : (isError ? t("error.title") : t("error.title"));
    var body = isSearch ? t("search.demoNote") : t("error.body");
    var detail = isSearch ? (t("search.query") + ": " + (tab.query || "")) : tab.url;
    if (isError && tab.errorText) { detail = tab.url + " · " + tab.errorText; }
    wrap.innerHTML =
      '<div class="int-card">' +
        "<h2>" + esc(title) + "</h2>" +
        '<div class="int-url">' + esc(detail) + "</div>" +
        "<p>" + esc(body) + "</p>" +
        '<div class="int-actions">' +
          '<button class="btn primary" data-act="host">' + esc(t("error.openInHost")) + "</button>" +
          '<button class="btn" data-act="home">' + esc(t("error.back")) + "</button>" +
        "</div>" +
      "</div>";
    wrap.querySelector('[data-act="host"]').addEventListener("click", function () {
      /* The button says "open in host", so it opens in the host's system
       * browser and reports the outcome the host reports back. */
      send("viewer.open-external", { url: isSearch ? SEARCH_BASE + encodeURIComponent(tab.query || "") : tab.url, tabId: tab.id });
    });
    wrap.querySelector('[data-act="home"]').addEventListener("click", function () { navigate(tab, "about:home"); });
    return wrap;
  }

  function buildHostPlaceholder(tab) {
    var wrap = document.createElement("div");
    wrap.className = "interstitial";
    wrap.innerHTML =
      '<div class="int-card">' +
        "<h2>" + esc(tab.title || tab.url) + "</h2>" +
        '<div class="int-url">' + esc(tab.url) + "</div>" +
        "<p>" + esc(t("settings.hostWebview2")) + "</p>" +
        '<div class="int-actions"><span class="pill live">' + esc(host.kind) + "</span>" +
        '<span class="pill">' + esc(PROTOCOL) + "</span></div>" +
      "</div>";
    return wrap;
  }

  /* pages: moved to assets/js/parts/pages.js (loaded on demand).
   * These stubs keep every call site working: the first call fetches the part,
   * queues the call, and the queue replays it as soon as the script lands. */
  function buildInternal() { return partCall("pages", "buildInternal", arguments); }
  function buildProfile() { return partCall("pages", "buildProfile", arguments); }

  function renderView(tab) {
    if (!tab.view) {
      tab.view = document.createElement("div");
      tab.view.className = "view";
      viewsEl.appendChild(tab.view);
    } else if (tab.view.parentNode !== viewsEl) {
      viewsEl.appendChild(tab.view);
    }
    tab.view.innerHTML = "";
    if (tab.kind === "ntp") { tab.view.appendChild(buildNtp(tab)); }
    else if (tab.kind === "history" || tab.kind === "favorites" || tab.kind === "collections" ||
      tab.kind === "profile" || tab.kind === "extensions") {
      /* Internal pages live in a split part: paint a placeholder, then render
       * this tab again the moment the script lands. */
      if (parts.pages) {
        tab.view.appendChild(parts.pages.buildInternal(tab));
      } else {
        var waiting = document.createElement("div");
        waiting.className = "internal-wait";
        waiting.textContent = t("part.loading");
        tab.view.appendChild(waiting);
        ensurePart("pages", function () {
          if (tab.view && tab.view.parentNode) { renderView(tab); }
        });
      }
    }
    else if (tab.kind === "doc") {
      /* Same handshake as the internal pages: the reader script is not in the
       * boot bundle, so the first doc tab paints a placeholder and re-renders
       * itself once the part lands. */
      var docView = buildDoc(tab);
      if (docView) {
        tab.view.appendChild(docView);
      } else {
        var docWait = document.createElement("div");
        docWait.className = "internal-wait";
        docWait.textContent = t("doc.loading");
        tab.view.appendChild(docWait);
        ensurePart("reader", function () {
          if (tab.view && tab.view.parentNode) { renderView(tab); }
        });
      }
    }
    else if (tab.kind === "app") { tab.view.appendChild(buildAppView(tab)); }
    else if (tab.kind === "web" || tab.kind === "page") {
      tab.view.appendChild(state.renderIframe ? buildFrame(tab) : buildHostPlaceholder(tab));
    } else { tab.view.appendChild(buildInterstitial(tab)); }
    tab.view.hidden = tab.id !== state.activeTab;
  }

  function renderSidebar() {
    if (!els.sbApps) { return; }
    els.sbApps.innerHTML = "";
    APPS.forEach(function (app) {
      var b = document.createElement("button");
      b.type = "button";
      b.className = "sb-app";
      b.title = t(app.nameKey);
      b.innerHTML = '<span class="sb-app-tile" style="--c:' + esc(app.color) + '">' + esc(app.code) + "</span>" +
                    '<span class="sb-app-name">' + esc(t(app.nameKey)) + "</span>";
      /* A retired or uninstalled product still gets an entry (the user may
       * install it), but it must not look launchable: dim it and say so. */
      var live = state.apps || {};
      if (live[app.prefix] && live[app.prefix].installed === false) {
        b.classList.add("off");
        b.style.opacity = "0.55";
        b.title = t(app.nameKey) + " · " + t("app.notInstalled");
      }
      b.addEventListener("click", function () { openUrl(app.url, "current"); });
      els.sbApps.appendChild(b);
    });
    if (els.sbCount) { els.sbCount.textContent = String(state.tabs.length); }
    if (!els.sbTabs) { return; }
    var filter = (els.sbSearch && els.sbSearch.value || "").trim().toLowerCase();
    els.sbTabs.innerHTML = "";
    var shown = 0;
    state.tabs.forEach(function (tab) {
      if (filter && (tab.title || "").toLowerCase().indexOf(filter) < 0 && tab.url.toLowerCase().indexOf(filter) < 0) { return; }
      shown += 1;
      var row = document.createElement("button");
      row.type = "button";
      row.className = "sb-tab" + (tab.id === state.activeTab ? " active" : "");
      row.dataset.tabId = tab.id;
      row.innerHTML = '<span class="tab-fav">' + faviconHtml(tab, 16) + "</span>" +
                      '<span class="sb-tab-title">' + esc(tab.title) + "</span>" +
                      (tab.loading ? icon("reload") : "");
      row.addEventListener("click", function () { showTab(tab.id); });
      els.sbTabs.appendChild(row);
    });
    if (!shown) {
      var empty = document.createElement("div");
      empty.className = "sb-empty";
      empty.textContent = t("sidebar.empty");
      els.sbTabs.appendChild(empty);
    }
    Icons.hydrate(els.sbTabs);
  }

  function syncOmnibox() {
    if (!els.address) { return; }
    var tab = activeTab();
    var value = "";
    if (tab && tab.url !== "about:home") { value = tab.url; }
    els.address.value = value;
    if (document.activeElement !== els.address) { els.address.dataset.pristine = "1"; }
    var scheme = els.omniScheme;
    if (scheme) {
      var showScheme = !!(value && !/^(inc|about|search):/i.test(value));
      scheme.hidden = !showScheme;
      if (showScheme) {
        var m = /^([a-z][a-z0-9+.-]*):\/\//i.exec(value);
        scheme.textContent = (m ? m[1] : "https") + "://";
      }
    }
    if (els.omniLeading) {
      var kind = tab ? tab.kind : "ntp";
      els.omniLeading.innerHTML = kind === "web" ? icon("lock") : (kind === "ntp" ? icon("search") : icon("globe"));
    }
    updateFavoriteButton();
  }

  function updateFavoriteButton() {
    if (!els.btnFavorite) { return; }
    var tab = activeTab();
    var on = !!(tab && isFavorite(tab.url));
    els.btnFavorite.classList.toggle("on", on);
    els.btnFavorite.dataset.icon = on ? "star-fill" : "star";
    els.btnFavorite.innerHTML = icon(on ? "star-fill" : "star");
    els.btnFavorite.setAttribute("title", t("nav.favorite"));
  }

  function updateNavButtons() {
    var tab = activeTab();
    if (els.btnBack) { els.btnBack.disabled = !tab || tab.historyIndex <= 0; }
    if (els.btnForward) { els.btnForward.disabled = !tab || tab.historyIndex >= tab.history.length - 1; }
  }

  /* 打印交给真正的页面：只有 webview 里的网页能打印，内页与产品 iframe
   * 没有可打印的文档，就直说，而不是发一条没人处理的 shell.command。 */
  function printActive() {
    var tab = activeTab();
    if (!tab) { return false; }
    var guest = tab.view ? tab.view.querySelector("webview") : null;
    if (guest && typeof guest.print === "function") {
      try { guest.print({}); toast(t("toast.printing")); return true; } catch (e) { /* fall through */ }
    }
    toast(t("toast.printUnavailable"));
    return false;
  }

  function openUrl(url, disposition) {
    if (disposition === "newTab") {
      var nt = newTab(url);
      send("shell.open", { tabId: nt.id, url: nt.url, kind: nt.kind, title: nt.title, disposition: "newTab" });
      return nt;
    }
    var tab = activeTab();
    if (tab) { navigate(tab, url); return tab; }
    return newTab(url);
  }

  /* ------------------------------------------------------------------ *
   * favorites
   * ------------------------------------------------------------------ */
  function isFavorite(url) {
    return settings.favorites.some(function (f) { return f.url === url; });
  }
  function openTranslator() {
    openUrl("https://www.bing.com/translator/", "newTab");
    toast(t("toast.translatorOpened"));
  }

  function toggleFavorite(url) {
    var u = url || (activeTab() && activeTab().url);
    if (!u) { return; }
    if (isFavorite(u)) {
      settings.favorites = settings.favorites.filter(function (f) { return f.url !== u; });
      toast(t("toast.favRemoved"));
    } else {
      var app = appFromUrl(u);
      settings.favorites.push({
        url: u, label: titleFor(u),
        code: app ? app.code : "", color: app ? app.color : "#0f6cbd"
      });
      toast(t("toast.favAdded"));
    }
    saveSettings();
    state.tabs.forEach(function (tb) { if (tb.kind === "ntp") { renderView(tb); } });
    updateFavoriteButton();
    send("shell.favorite", { url: u, active: isFavorite(u) });
  }

  /* ------------------------------------------------------------------ *
   * theme / locale
   * ------------------------------------------------------------------ */
  function effectiveTheme() {
    if (settings.themeMode === "system") {
      try { return window.matchMedia("(prefers-color-scheme: light)").matches ? "light" : "dark"; } catch (e) { return "dark"; }
    }
    return settings.themeMode === "light" ? "light" : "dark";
  }
  function applyTheme(mode, opts) {
    opts = opts || {};
    settings.themeMode = mode;
    var th = effectiveTheme();
    document.documentElement.dataset.theme = th;
    document.documentElement.dataset.acrylic = settings.acrylic ? "on" : "off";
    $all("[data-theme-set]").forEach(function (b) { b.classList.toggle("active", b.dataset.themeSet === mode); });
    if (!opts.silent) { saveSettings(); send("shell.theme", { theme: th, mode: mode }); }
    if (!opts.noRerender) { reRenderNtp(); }
  }
  function applyLocale(loc, opts) {
    opts = opts || {};
    settings.locale = I18n.setLocale(loc);
    I18n.setLocale(settings.locale);
    document.documentElement.lang = settings.locale;
    $all("[data-locale-set]").forEach(function (b) { b.classList.toggle("active", b.dataset.localeSet === settings.locale); });
    applyI18n();
    state.tabs.forEach(function (tab) {
      if (tab.kind === "ntp" || tab.kind === "search" || tab.kind === "error" || tab.kind === "page") { renderView(tab); }
      else { tab.title = titleFor(tab.url); }
    });
    renderTabs(); renderSidebar(); syncOmnibox(); renderHostInfo();
    if (!opts.silent) { saveSettings(); send("shell.locale", { locale: settings.locale }); }
  }
  /* The About rows are read at boot and again every time the dialog opens: the
   * product list only becomes true once the host answers, and boot usually
   * beats that answer. */
  function renderAboutRows() {
    if (els.aboutVersion) { els.aboutVersion.textContent = "v" + VERSION; }
    /* The bridge function is an internal name, so it goes to the tooltip. */
    if (els.aboutHost) { els.aboutHost.textContent = host.kind; els.aboutHost.title = host.api || ""; }
    if (els.aboutApps) { els.aboutApps.textContent = installedAppCodes(); }
  }

  function reRenderNtp() {
    state.tabs.forEach(function (tab) { if (tab.kind === "ntp") { renderView(tab); } });
    if (state.tabs.some(function (x) { return x.kind === "ntp"; })) { renderSidebar(); }
  }

  function applyI18n() {
    $all("[data-i18n]").forEach(function (el) { el.textContent = t(el.dataset.i18n); });
    $all("[data-i18n-title]").forEach(function (el) { el.setAttribute("title", t(el.dataset.i18nTitle)); });
    $all("[data-i18n-placeholder]").forEach(function (el) { el.setAttribute("placeholder", t(el.dataset.i18nPlaceholder)); });
    document.title = t("app.title");
    if (els.aboutVersion) { els.aboutVersion.textContent = "v" + VERSION; }
    if (els.menuVersion) { els.menuVersion.textContent = "v" + VERSION; }
    var hostPill = els.menuHostPill;
    if (hostPill) {
      hostPill.textContent = host.kind === "demo" ? t("status.demo") : t("status.host") + " · " + host.kind;
      hostPill.classList.toggle("live", host.kind !== "demo");
    }
    if (els.hostModeHint) {
      els.hostModeHint.textContent = host.kind === "demo" ? t("settings.hostDemo")
        : host.kind === "webview2" ? t("settings.hostWebview2")
        : host.kind === "bridge" ? t("settings.hostBridge")
        : t("settings.hostCef");
    }
    if (els.setHostPill) { els.setHostPill.textContent = host.kind; }
    if (els.setHostApi) { els.setHostApi.textContent = host.api; }
    renderAboutRows();
  }

  /* ------------------------------------------------------------------ *
   * menu / dialogs / toast / devtools
   * ------------------------------------------------------------------ */
  var toastTimer = null;
  function toast(msg) {
    if (!els.toast) { return; }
    els.toast.textContent = msg;
    els.toast.hidden = false;
    if (toastTimer) { window.clearTimeout(toastTimer); }
    toastTimer = window.setTimeout(function () { els.toast.hidden = true; }, 2600);
  }

  /* dialogs: moved to assets/js/parts/dialogs.js (loaded on demand).
   * These stubs keep every call site working: the first call fetches the part,
   * queues the call, and the queue replays it as soon as the script lands. */
  function toggleMenu() { return partCall("dialogs", "toggleMenu", arguments); }
  function openDialog() { return partCall("dialogs", "openDialog", arguments); }
  function closeDialog() { return partCall("dialogs", "closeDialog", arguments); }
  function renderHostInfo() { return partCall("dialogs", "renderHostInfo", arguments); }
  function setDevtools() { return partCall("dialogs", "setDevtools", arguments); }

  function logLine(entry) {
    if (!els.dtLog) { return; }
    if (els.dtLog.querySelector(".log-empty")) { els.dtLog.innerHTML = ""; }
    var div = document.createElement("div");
    div.className = "log-line " + entry.dir;
    var time = new Date(entry.ts);
    var hh = String(time.getHours()).padStart(2, "0");
    var mm = String(time.getMinutes()).padStart(2, "0");
    var ss = String(time.getSeconds()).padStart(2, "0");
    div.innerHTML = '<span class="log-time">' + hh + ":" + mm + ":" + ss + "</span>" +
      '<span class="log-dir">' + (entry.dir === "to-host" ? "\u2192 host" : "\u2190 shell") + "</span>" +
      '<span class="log-type">' + esc(entry.type) + "</span>" +
      '<span class="log-payload">' + esc(JSON.stringify(entry.payload)) + "</span>";
    els.dtLog.appendChild(div);
    els.dtLog.scrollTop = els.dtLog.scrollHeight;
  }

  /* dialogs: moved to assets/js/parts/dialogs.js (loaded on demand).
   * These stubs keep every call site working: the first call fetches the part,
   * queues the call, and the queue replays it as soon as the script lands. */
  function toggleMenu() { return partCall("dialogs", "toggleMenu", arguments); }
  function openDialog() { return partCall("dialogs", "openDialog", arguments); }
  function closeDialog() { return partCall("dialogs", "closeDialog", arguments); }
  function renderHostInfo() { return partCall("dialogs", "renderHostInfo", arguments); }
  function setDevtools() { return partCall("dialogs", "setDevtools", arguments); }

  /* ------------------------------------------------------------------ *
   * host -> shell message handling
   * ------------------------------------------------------------------ */
  function handleHostMessage(type, p) {
    switch (type) {
      case "host.info":
        host.info = p;
        applyI18n(); renderHostInfo();
        if (state.devtoolsOpen) { renderHostInfo(); }
        break;
      case "host.apps":
        /* 宿主报告每个产品是否装在这台机器上；NTP 的卡片据此标「未安装」，
         * 免得用户点了才发现起不来。 */
        state.apps = (p && p.apps) || {};
        state.tabs.forEach(function (tb) { if (tb.kind === "ntp") { renderView(tb); } });
        break;
      case "host.app": {
        var pf = String(p.app || "");
        state.appPending[pf] = false;
        if (p.url) {
          state.appUrls[pf] = p.url;
          state.tabs.forEach(function (tb) {
            var a = appById(tb.appId);
            if (a && a.prefix === pf) {
              tb.kind = "web"; tb.url = p.url; tb.frameUrl = p.url;
              recordHistory(p.url, t(a.nameKey));
              renderView(tb);
            }
          });
          renderTabs(); syncOmnibox();
        } else {
          state.appErrors[pf] = p.error || "unavailable";
          state.tabs.forEach(function (tb) {
            var a = appById(tb.appId);
            if (a && a.prefix === pf) { renderView(tb); }
          });
          toast(t("app.failed") + ": " + (p.error || "unavailable"));
        }
        break;
      }
      case "host.doc":
        /* Both shell.openfile and shell.readfile answer with this frame, and a
         * cancelled dialog answers with canceled:true so no tab is created. */
        openDoc(p);
        break;
      case "host.copy":
        /* The renderer clipboard needs focus; the host's does not. */
        toast(t(p && p.ok ? "doc.copied" : "doc.copyFailed"));
        break;
      case "host.tab": {
        var nt = newTab(p.url || "about:home", { activate: p.activate !== false, title: p.title });
        if (p.tabId) { nt.id = p.tabId; renderTabs(); renderSidebar(); }
        break;
      }
      case "host.tab-update": {
        var tab = tabById(p.tabId) || activeTab();
        if (!tab) { break; }
        if (p.url) { tab.url = p.url; tab.kind = p.kind || kindFor(p.url); tab.frameUrl = p.frameUrl || tab.frameUrl; }
        if (p.title) { tab.title = p.title; }
        tab.loading = !!p.loading;
        renderTabs(); renderSidebar();
        if (tab.id === state.activeTab) { syncOmnibox(); }
        break;
      }
      case "host.close-tab":
        closeTab(p.tabId || state.activeTab);
        break;
      case "host.activate-tab":
        if (p.tabId) { showTab(p.tabId); }
        break;
      case "host.theme":
        applyTheme(p.mode || p.theme || "dark", { silent: true });
        break;
      case "host.locale":
        applyLocale(p.locale || "zh-CN", { silent: true });
        break;
      case "host.navigate":
        if (activeTab()) { navigate(activeTab(), p.url, { push: p.push !== false }); }
        break;
      case "host.favorite-list":
        if (p.favorites && p.favorites.length) {
          settings.favorites = p.favorites;
          saveSettings();
          state.tabs.forEach(function (tb) { if (tb.kind === "ntp") { renderView(tb); } });
          updateFavoriteButton();
        }
        break;
      case "host.config":
        if (p.themeMode) { applyTheme(p.themeMode, { silent: true }); }
        if (p.locale) { applyLocale(p.locale, { silent: true }); }
        if (p.sidebar !== undefined) { setSidebar(!!p.sidebar); }
        if (p.acrylic !== undefined) { settings.acrylic = !!p.acrylic; applyTheme(settings.themeMode, { silent: true, noRerender: true }); }
        if (p.home) { settings.home = p.home; }
        if (p.frame === false) { document.documentElement.dataset.frame = "0"; }
        if (p.render === "iframe") { state.renderIframe = true; }
        if (p.render === "native") { state.renderIframe = false; }
        if (activeTab()) { renderView(activeTab()); }
        break;
      case "host.command-result":
        toast(esc(p.name) + ": " + (p.ok ? "ok" : (p.reason || "unavailable")));
        break;
      case "host.search-result":
        break;
      case "host.session-restore":
        if (p && p.tabs && p.tabs.length) { restoreSession(p); }
        break;
      case "host.playzone":
        if (p && p.action === "close") { pzClose(); }
        else if (p && p.action === "open") { pzOpen(); }
        break;
      case "host.download":
        dlSnapshot(p);
        break;
      case "host.devtools":
        state.devtoolsHost = p || {};
        state.devtoolsHostOpen = !!(p && p.open);
        if (p && p.error) { toast(t("toast.devtoolsFailed", { why: p.error })); }
        break;
      case "host.unsupported":
        toast(t("toast.hostUnsupported", { what: (p && p.type) || "?" }));
        break;
      case "host.openExternal":
        if (p && p.ok) { toast(t("toast.openedExternal")); }
        else { toast(t("toast.openExternalFailed", { why: (p && p.error) || "?" })); }
        break;
      default:
        break;
    }
  }

  function setSidebar(open) {
    settings.sidebar = !!open;
    els.body.classList.toggle("sb-collapsed", !open);
    saveSettings();
    renderHostInfo();
  }

  /* ------------------------------------------------------------------ *
   * menu actions
   * ------------------------------------------------------------------ */
  function menuAction(name) {
    switch (name) {
      case "new-tab": openUrl("about:home", "newTab"); toggleMenu(false); break;
    case "reopen-tab": toggleMenu(false); reopenClosedTab(); break;
      /* The host opens a real second window; printing the message name here
       * was a placeholder pretending to be feedback. */
      case "new-window": send("shell.window", { action: "new" }); toggleMenu(false); break;
      case "history": openUrl("about:history", "current"); toggleMenu(false); break;
      case "favorites": openUrl("about:favorites", "current"); toggleMenu(false); break;
      case "downloads": dlToggle(); toggleMenu(false); break;
      case "collections": openUrl("about:collections", "current"); toggleMenu(false); break;
      case "playzone": pzToggle(); toggleMenu(false); break;
      case "print": printActive(); toggleMenu(false); break;
      case "open-file": pickDoc(); toggleMenu(false); break;
      case "extensions": openUrl("about:extensions", "current"); toggleMenu(false); break;
      case "profile": openUrl("about:profile", "current"); toggleMenu(false); break;
      case "devtools":
        /* 真正的开发者工具由宿主打开（webview 的 guest 检查器或外壳页自身），
         * 页面里那份只是协议日志，不能冒充 DevTools。 */
        send("shell.devtools", { open: true, tab: "shell" });
        toggleMenu(false);
        break;
      case "protocol":
        setDevtools(true, "protocol");
        toggleMenu(false);
        break;
      case "settings": openDialog("settings"); break;
      case "about": openDialog("about"); break;
      default: break;
    }
  }

  /* ------------------------------------------------------------------ *
   * wiring
   * ------------------------------------------------------------------ */
  function cacheEls() {
    var nextEls = {
      body: $("#body"), sidebar: $("#sidebar"), tabs: $("#tabs"), views: $("#views"),
      address: $("#address"), omnibox: $("#omnibox"), omniLeading: $("#omniLeading"), omniScheme: $("#omniScheme"),
      btnBack: $("#btn-back"), btnForward: $("#btn-forward"), btnFavorite: $("#btn-favorite"),
      menu: $("#menu"), overlay: $("#overlay"), toast: $("#toast"), loadbar: $("#loadbar"),
      devtools: $("#devtools"), dtLog: $("#dtLog"), hostDl: $("#hostDl"),
      sbApps: $("#sbApps"), sbTabs: $("#sbTabs"), sbCount: $("#sbCount"), sbSearch: $("#sbSearch"),
      aboutVersion: $("#aboutVersion"), menuVersion: $("#menuVersion"), menuHostPill: $("#menuHostPill"),
      hostModeHint: $("#hostModeHint"), setHostPill: $("#setHostPill"), setHostApi: $("#setHostApi"),
      aboutHost: $("#aboutHost"), aboutApps: $("#aboutApps"), exitBody: $("#exitBody"), content: $("#content"),
      playzone: $("#playzone"), pzSelect: $("#pzSelect"), pzName: $("#pzName"),
      pzPrimary: $("#pzPrimary"), pzAccent: $("#pzAccent"), pzBg: $("#pzBg"),
      pzPreviewTile: $("#pzPreviewTile"), pzPreviewName: $("#pzPreviewName"), pzPreviewMeta: $("#pzPreviewMeta"),
      dlpanel: $("#dlpanel"), dlList: $("#dlList"), dlDir: $("#dlDir"), dlSummary: $("#dlSummary"),
      dlBadge: $("#dlBadge"), dlUrl: $("#dlUrl"), dlClear: $("#dl-clear"),
    };
    /* The parts and the published core API hold this object, so fill it in
     * place: replacing it would leave them looking at the empty one. */
    Object.keys(els).forEach(function (k) { delete els[k]; });
    Object.keys(nextEls).forEach(function (k) { els[k] = nextEls[k]; });
    viewsEl = els.views;
  }

  /* Pointer drag-sort for the tab strip: lift on the first 5px of movement,
   * reorder live with a FLIP shift on the neighbours, then rebound on release. */
  function wireTabDrag() {
    var drag = null;

    els.tabs.addEventListener("pointerdown", function (e) {
      if (e.button !== 0) { return; }
      var node = e.target.closest ? e.target.closest(".tab") : null;
      if (!node || node.classList.contains("exit")) { return; }
      if (e.target.closest && e.target.closest(".tab-close")) { return; }
      var rect = node.getBoundingClientRect();
      drag = {
        node: node, id: node.dataset.tabId, pointerId: e.pointerId,
        startX: e.clientX, startY: e.clientY, grabDX: e.clientX - rect.left,
        active: false, lastIndex: -1
      };
    });

    window.addEventListener("pointermove", function (e) {
      if (!drag || e.pointerId !== drag.pointerId) { return; }
      var dx0 = e.clientX - drag.startX, dy0 = e.clientY - drag.startY;
      if (!drag.active) {
        if (Math.abs(dx0) < 5 && Math.abs(dy0) < 5) { return; }
        drag.active = true;
        drag.node.classList.add("dragging");
        els.tabs.classList.add("tab-dragging");
        try { drag.node.setPointerCapture(e.pointerId); } catch (err) { /* ignore */ }
      }
      if (e.cancelable) { e.preventDefault(); }

      /* live reorder: index = number of neighbours whose centre is left of the pointer */
      var others = TabAnim.tabNodes().filter(function (n) { return n !== drag.node; });
      var before = 0;
      others.forEach(function (n) { var rb = n.getBoundingClientRect(); if (e.clientX > rb.left + rb.width / 2) { before += 1; } });
      if (before !== drag.lastIndex) {
        var prevRects = TabAnim.measure();
        var arr = state.tabs.filter(function (x) { return x.id !== drag.id; });
        var moving = tabById(drag.id);
        if (moving) {
          arr.splice(Math.min(before, arr.length), 0, moving);
          state.tabs = arr;
          drag.lastIndex = before;
          renderTabs({ prevRects: prevRects });
        }
      }

      var pr = els.tabs.getBoundingClientRect();
      var dx = (e.clientX - drag.grabDX - pr.left) - drag.node.offsetLeft;
      var dy = Math.max(-6, Math.min(6, dy0 * 0.25));
      drag.node.style.transition = "none";
      drag.node.style.transform = "translate3d(" + dx + "px," + dy + "px,0) scale(1.03)";
    });

    function release() {
      var d = drag;
      drag = null;
      if (!d) { return; }
      if (!d.active) { return; }
      TabAnim.suppressClick();
      var node = d.node;
      els.tabs.classList.remove("tab-dragging");
      node.style.transition = "";
      node.style.transform = "";
      node.classList.remove("dragging");
      node.classList.add("settle");                       // rebound keyframes
      window.setTimeout(function () { node.classList.remove("settle"); }, 430);
      TabAnim.updateIndicator(state.activeTab);
      renderTabs();
    }
    window.addEventListener("pointerup", release);
    window.addEventListener("pointercancel", release);
  }

  function wireEvents() {
    $("#btn-new-tab").addEventListener("click", function () { openUrl("about:home", "newTab"); toast(t("toast.newTab")); });
    $("#btn-tab-list").addEventListener("click", function () {
      if (els.body.classList.contains("sb-collapsed")) { setSidebar(true); }
      if (els.sbSearch) { els.sbSearch.focus(); }
    });
    $("#btn-back").addEventListener("click", function () { goBack(activeTab()); });
    $("#btn-forward").addEventListener("click", function () { goForward(activeTab()); });
    $("#btn-reload").addEventListener("click", function () { reload(activeTab()); });
    $("#btn-home").addEventListener("click", goHome);
    $("#btn-sidebar").addEventListener("click", function () { setSidebar(els.body.classList.contains("sb-collapsed")); });
    $("#btn-sidebar-close").addEventListener("click", function () { setSidebar(false); });
    $("#btn-favorite").addEventListener("click", function () { toggleFavorite(); });
    /* 翻译没有本地实现，也不假装有：按钮真的在新标签页里打开翻译站点，
     * 用户看到的是可用的网页，而不是一条「已发送」的假回执。 */
    $("#btn-translate").addEventListener("click", function () { openTranslator(); });
    $("#btn-menu").addEventListener("click", function (e) { e.stopPropagation(); toggleMenu(els.menu.hidden); });
    $("#btn-collections").addEventListener("click", function () { menuAction("collections"); });
    /* 扩展与个人资料还没有实现，按钮就直说没实现：发一条宿主根本不理的
     * shell.command 再弹「已发送」才是骗人。 */
    $("#btn-extensions").addEventListener("click", function () { openUrl("about:extensions", "current"); });
    $("#btn-profile").addEventListener("click", function () { openUrl("about:profile", "current"); });
    $("#btn-sb-settings").addEventListener("click", function () { openDialog("settings"); });
    $all(".cap-btn").forEach(function (b) {
      b.addEventListener("click", function () {
        var map = { "cap-min": "minimize", "cap-max": "maximize", "cap-close": "close" };
        if (b.id === "cap-close") { requestExit(); return; }   // save session first
        send("shell.window", { action: map[b.id] });
        toast("shell.window · " + map[b.id]);
      });
    });

    // Downloads panel (InfinityViewer's built-in manager)
    $("#btn-downloads").addEventListener("click", function (e) { e.stopPropagation(); dlToggle(); });
    $("#dl-close").addEventListener("click", function () { dlClose(); });
    $("#dl-folder").addEventListener("click", function () { dlCommand("folder"); });
    els.dlClear.addEventListener("click", function () { dlCommand("clear"); });
    $("#dlAdd").addEventListener("click", dlAddFromInput);
    els.dlUrl.addEventListener("keydown", function (e) {
      if (e.key === "Enter") { e.preventDefault(); dlAddFromInput(); }
    });
    els.dlList.addEventListener("click", function (e) {
      var b = e.target.closest ? e.target.closest("[data-dl-action]") : null;
      if (!b) { return; }
      dlCommand(b.dataset.dlAction, { id: b.dataset.dlId });
    });

    // Play Zone entry points + panel
    $("#btn-playzone").addEventListener("click", pzToggle);
    $("#pz-close").addEventListener("click", function () { pzClose(); });
    $("#pz-new").addEventListener("click", function () {
      var z = pzNewZone();
      pzOpen(z.id);
      toast(t("playzone.created", { name: z.name }));
    });
    els.pzSelect.addEventListener("change", function () { pzOpen(els.pzSelect.value); });
    $all("#pzTheme button").forEach(function (b) {
      b.addEventListener("click", function () {
        var z = pzActive();
        if (!z) { return; }
        z.theme = b.dataset.pzTheme;
        pzSave(); pzRender();
      });
    });
    els.pzName.addEventListener("input", function () { var z = pzActive(); if (z) { z.name = els.pzName.value; pzSave(); pzRender(); } });
    els.pzPrimary.addEventListener("input", function () { var z = pzActive(); if (z) { z.primary = els.pzPrimary.value; pzSave(); pzRender(); } });
    els.pzAccent.addEventListener("input", function () { var z = pzActive(); if (z) { z.accent = els.pzAccent.value; pzSave(); pzRender(); } });
    els.pzBg.addEventListener("input", function () { var z = pzActive(); if (z) { z.bg = els.pzBg.value; pzSave(); pzRender(); } });
    // no audio controls: the shell never plays sound (user rule)

    // session settings
    $("#setRestore").addEventListener("change", function (e) { settings.restoreSession = e.target.checked; saveSettings(); });
    $("#setExitAsk").addEventListener("change", function (e) { settings.exitAsk = e.target.checked; saveSettings(); });
    $("#btn-session-save").addEventListener("click", function () {
      var s = saveSession("manual");
      if (s) { toast(t("toast.sessionSaved", { n: s.tabs.length })); }
    });
    $("#btn-session-clear").addEventListener("click", function () { clearSession(); toast(t("toast.sessionCleared")); });
    $("#btn-exit-confirm").addEventListener("click", function () {
      var chk = document.getElementById("exitDontAsk");
      if (chk && chk.checked) { settings.exitAsk = true; saveSettings(); }
      var snap = saveSession("exit");
      closeDialog();
      send("shell.window", { action: "close", session: snap });
      toast(t("toast.sessionSaved", { n: snap ? snap.tabs.length : 0 }));
    });

    // tab strip
    els.tabs.addEventListener("click", function (e) {
      if (TabAnim.consumeClickSuppress()) { return; }   // click that ended a drag
      var closeBtn = e.target.closest(".tab-close");
      var tabEl = e.target.closest(".tab");
      if (!tabEl) { return; }
      var id = tabEl.dataset.tabId;
      if (closeBtn) { e.stopPropagation(); closeTab(id); toast(t("toast.closed")); return; }
      showTab(id);
    });
    els.tabs.addEventListener("auxclick", function (e) {
      if (e.button !== 1) { return; }
      var tabEl = e.target.closest(".tab");
      if (tabEl) { e.preventDefault(); closeTab(tabEl.dataset.tabId); }
    });
    wireTabDrag();

    // omnibox
    els.address.addEventListener("focus", function () {
      els.omnibox.classList.add("focus");
      var tab = activeTab();
      if (tab && tab.url !== "about:home") { els.address.value = tab.url; }
      window.setTimeout(function () { els.address.select(); }, 0);
    });
    els.address.addEventListener("blur", function () { els.omnibox.classList.remove("focus"); syncOmnibox(); });
    els.address.addEventListener("keydown", function (e) {
      if (e.key !== "Enter") { return; }
      e.preventDefault();
      var value = els.address.value.trim();
      if (!value) { return; }
      if (e.altKey) { openUrl(value, "newTab"); }
      else { navigate(activeTab(), value); }
      els.address.blur();
    });
    els.address.addEventListener("input", function () {
      els.omniScheme.hidden = true;
      els.omniLeading.innerHTML = /^[a-z][a-z0-9+.-]*:\/\//i.test(els.address.value) ? icon("globe") : icon("search");
    });

    // sidebar search
    if (els.sbSearch) { els.sbSearch.addEventListener("input", renderSidebar); }

    // menu
    els.menu.addEventListener("click", function (e) {
      var item = e.target.closest(".mi[data-action]");
      if (item) { menuAction(item.dataset.action); return; }
      var themeBtn = e.target.closest("[data-theme-set]");
      if (themeBtn) { applyTheme(themeBtn.dataset.themeSet); return; }
      var localeBtn = e.target.closest("[data-locale-set]");
      if (localeBtn) { applyLocale(localeBtn.dataset.localeSet); return; }
    });
    document.addEventListener("click", function (e) {
      if (!state.menuOpen) { return; }
      if (e.target.closest("#menu") || e.target.closest("#btn-menu")) { return; }
      toggleMenu(false);
    });

    // dialogs
    els.overlay.addEventListener("click", function (e) {
      if (e.target === els.overlay) { closeDialog(); }
      var closeBtn = e.target.closest("[data-close-dialog]");
      if (closeBtn) { closeDialog(); }
      var themeBtn = e.target.closest("#dialog-settings [data-theme-set]");
      if (themeBtn) { applyTheme(themeBtn.dataset.themeSet); }
      var localeBtn = e.target.closest("#dialog-settings [data-locale-set]");
      if (localeBtn) { applyLocale(localeBtn.dataset.localeSet); }
    });
    $("#btn-reset").addEventListener("click", function () {
      /* reset in place: parts hold this object */
      var fresh = JSON.parse(JSON.stringify(DEFAULTS));
      Object.keys(settings).forEach(function (k) { delete settings[k]; });
      Object.keys(fresh).forEach(function (k) { settings[k] = fresh[k]; });
      saveSettings();
      applyTheme(settings.themeMode, { silent: true });
      applyLocale(settings.locale, { silent: true });
      setSidebar(settings.sidebar);
      $("#setHome").value = settings.home;
      $("#setAcrylic").checked = settings.acrylic;
      $("#setSidebar").checked = settings.sidebar;
      toast(t("toast.reset"));
    });
    $("#setAcrylic").addEventListener("change", function (e) {
      settings.acrylic = e.target.checked; saveSettings();
      applyTheme(settings.themeMode, { silent: true, noRerender: true });
    });
    $("#setSidebar").addEventListener("change", function (e) { setSidebar(e.target.checked); });
    $("#setHome").addEventListener("change", function (e) { settings.home = e.target.value.trim() || "inc://cloud"; saveSettings(); });

    // devtools
    $all(".dt-tab").forEach(function (b) {
      b.addEventListener("click", function () { setDevtools(true, b.dataset.dt); });
    });
    $("#dt-clear").addEventListener("click", function () { Log.items = []; els.dtLog.innerHTML = '<div class="log-empty">' + esc(t("devtools.empty")) + "</div>"; });
    $("#dt-close").addEventListener("click", function () { setDevtools(false); });
    $("#dt-simulate").addEventListener("click", function () {
      var tab = activeTab();
      if (tab) { hostEmit("host.tab-update", { tabId: tab.id, url: tab.url, title: tab.title, loading: true }); }
      hostEmit("host.info", { host: "demo", engine: "Chromium Trim (demo runtime)", runtime: "iframe", protocol: PROTOCOL, shell: VERSION, ua: navigator.userAgent });
    });
    $("#dt-copy").addEventListener("click", function () {
      var text = Log.items.map(function (e) { return e.dir + " " + e.type + " " + JSON.stringify(e.payload); }).join("\n");
      try {
        if (navigator.clipboard) { navigator.clipboard.writeText(text); }
        else {
          var ta = document.createElement("textarea");
          ta.value = text; document.body.appendChild(ta); ta.select();
          document.execCommand("copy"); document.body.removeChild(ta);
        }
        toast(t("toast.copied"));
      } catch (err) { toast("copy failed"); }
    });

    window.addEventListener("resize", function () {
      send("shell.content-rect", rectPayload());
      TabAnim.updateIndicator(state.activeTab);
      if (state.devtoolsOpen && state.devtoolsTab === "host") { renderHostInfo(); }
    });
    if (window.matchMedia) {
      try {
        window.matchMedia("(prefers-color-scheme: light)").addEventListener("change", function () {
          if (settings.themeMode === "system") { applyTheme("system", { silent: true }); }
        });
      } catch (e) { /* older engines */ }
    }

    document.addEventListener("keydown", onKeydown);
  }

  function rectPayload() {
    var r = els.content ? els.content.getBoundingClientRect() : { x: 0, y: 0, width: 0, height: 0 };
    return { x: Math.round(r.x), y: Math.round(r.y), width: Math.round(r.width), height: Math.round(r.height) };
  }

  function onKeydown(e) {
    var ctrl = e.ctrlKey || e.metaKey;
    var key = e.key;
    if (key === "Escape") {
      if (state.dialog) { closeDialog(); return; }
      if (state.menuOpen) { toggleMenu(false); return; }
      if (playzone.open) { pzClose(); return; }
      if (state.devtoolsOpen) { setDevtools(false); return; }
    }
    if (key === "F12" || (ctrl && e.shiftKey && (key === "I" || key === "i"))) {
      e.preventDefault();
      send("shell.devtools", { open: !state.devtoolsHostOpen, tab: "shell" });
      return;
    }
    if (key === "F5") { e.preventDefault(); reload(activeTab()); return; }
    if (key === "F6") { e.preventDefault(); els.address.focus(); return; }
    if (ctrl && !e.shiftKey && (key === "l" || key === "L")) { e.preventDefault(); els.address.focus(); return; }
    if (ctrl && !e.shiftKey && (key === "t" || key === "T")) { e.preventDefault(); openUrl("about:home", "newTab"); return; }
    if (ctrl && !e.shiftKey && (key === "w" || key === "W")) { e.preventDefault(); closeTab(state.activeTab); return; }
    if (ctrl && !e.shiftKey && (key === "r" || key === "R")) { e.preventDefault(); reload(activeTab()); return; }
    if (ctrl && !e.shiftKey && (key === "d" || key === "D")) { e.preventDefault(); toggleFavorite(); return; }
    if (ctrl && !e.shiftKey && (key === "p" || key === "P")) { e.preventDefault(); menuAction("print"); return; }
    /* Ctrl+O opens a local document in a reader tab; Ctrl+Shift+O stays the
     * favorites page, so the two must not be confused. */
    if (ctrl && !e.shiftKey && (key === "o" || key === "O")) { e.preventDefault(); pickDoc(); return; }
    if (ctrl && !e.shiftKey && (key === "h" || key === "H")) { e.preventDefault(); openUrl("about:history", "current"); return; }
    /* The menu prints Ctrl+J for downloads and Ctrl+N for a new window; both
     * were advertised without a branch here, so the keys did nothing. */
    if (ctrl && !e.shiftKey && (key === "j" || key === "J")) { e.preventDefault(); menuAction("downloads"); return; }
    if (ctrl && !e.shiftKey && (key === "n" || key === "N")) { e.preventDefault(); menuAction("new-window"); return; }
    if (ctrl && e.shiftKey && (key === "T" || key === "t")) { e.preventDefault(); reopenClosedTab(); return; }
    if (ctrl && e.shiftKey && (key === "O" || key === "o")) { e.preventDefault(); openUrl("about:favorites", "current"); return; }
    if (ctrl && e.shiftKey && (key === "Y" || key === "y")) { e.preventDefault(); openUrl("about:collections", "current"); return; }
    if (ctrl && e.shiftKey && (key === "P" || key === "p")) { e.preventDefault(); setDevtools(true, "protocol"); return; }
    if (ctrl && e.shiftKey && (key === "E" || key === "e")) { e.preventDefault(); setSidebar(els.body.classList.contains("sb-collapsed")); return; }
    if (ctrl && e.shiftKey && (key === "G" || key === "g")) { e.preventDefault(); pzToggle(); return; }
    if (e.altKey && key === "ArrowLeft") { e.preventDefault(); goBack(activeTab()); return; }
    if (e.altKey && key === "ArrowRight") { e.preventDefault(); goForward(activeTab()); return; }
    if (e.altKey && key === "Home") { e.preventDefault(); goHome(); return; }
    if (ctrl && key === "Tab") {
      e.preventDefault();
      var i = state.tabs.findIndex(function (x) { return x.id === state.activeTab; });
      var n = state.tabs.length;
      var next = e.shiftKey ? (i - 1 + n) % n : (i + 1) % n;
      showTab(state.tabs[next].id);
      return;
    }
    if (ctrl && /^[1-9]$/.test(key)) {
      var idx = parseInt(key, 10) - 1;
      if (state.tabs[idx]) { e.preventDefault(); showTab(state.tabs[idx].id); }
      return;
    }
    if (e.altKey && (key === "f" || key === "F")) { e.preventDefault(); toggleMenu(els.menu.hidden); return; }
  }

  /* anim: moved to assets/js/parts/anim.js (loaded on demand).
   * These stubs keep every call site working: the first call fetches the part,
   * queues the call, and the queue replays it as soon as the script lands. */
  function startAnimDemo() { return partCall("anim", "startAnimDemo", arguments); }
  function writeAnimProbe() { return partCall("anim", "writeAnimProbe", arguments); }
  function freezeAnim() { return partCall("anim", "freezeAnim", arguments); }

  /* ------------------------------------------------------------------ *
   * session persistence: save tabs on exit, restore them on next launch
   * localStorage["infinity-shell-session"] (schema documented in report.md)
   * ------------------------------------------------------------------ */
  var SESSION_KEY = "infinity-shell-session";
  var WINDOW_KEY = "infinity-shell-window-id";
  var _winId = null;

  function windowId() {
    if (_winId) { return _winId; }
    try {
      var v = sessionStorage.getItem(WINDOW_KEY);
      if (!v) { v = uid("win"); sessionStorage.setItem(WINDOW_KEY, v); }
      _winId = v;
    } catch (e) { _winId = uid("win"); }
    return _winId;
  }
  function sessionSnapshot() {
    return {
      v: 1, windowId: windowId(), savedAt: Date.now(), activeTabId: state.activeTab,
      home: settings.home,
      tabs: state.tabs.map(function (tb) {
        return { id: tb.id, url: tb.url, title: tb.title, kind: tb.kind, appId: tb.appId || null, frameUrl: tb.frameUrl || null };
      })
    };
  }
  function saveSession(reason) {
    if (!state.tabs.length) { return null; }
    var snap = sessionSnapshot();
    try { localStorage.setItem(SESSION_KEY, JSON.stringify(snap)); } catch (e) { /* storage blocked */ }
    send("shell.session-save", {
      reason: reason || "auto", windowId: snap.windowId, savedAt: snap.savedAt,
      activeTabId: snap.activeTabId, tabs: snap.tabs
    });
    updateSessionInfo();
    return snap;
  }
  function readSession() {
    try {
      var raw = localStorage.getItem(SESSION_KEY);
      if (!raw) { return null; }
      var s = JSON.parse(raw);
      if (!s || s.v !== 1 || !s.tabs || !s.tabs.length) { return null; }
      return s;
    } catch (e) { return null; }
  }
  function clearSession() {
    try { localStorage.removeItem(SESSION_KEY); } catch (e) { /* ignore */ }
    updateSessionInfo();
  }
  /* Rebuild the tab list without touching the network: the active tab is
   * rendered, the rest stay lazy and are rendered on first activation. */
  function restoreSession(snap) {
    state.tabs = [];
    $all(".tab", els.tabs).forEach(function (n) { if (n.parentNode) { n.parentNode.removeChild(n); } });
    snap.tabs.forEach(function (st) {
      var url = st.url || "about:home";
      var target = resolveTarget(url);
      state.tabs.push({
        id: uid("tab"), url: target.url, kind: st.kind || target.kind,
        frameUrl: st.frameUrl || target.frameUrl || null, appId: st.appId || target.appId || null,
        query: null, title: st.title || titleFor(target.url), loading: false, audio: false,
        view: null, history: [target.url], historyIndex: 0, lazy: true
      });
    });
    var idx = 0;
    for (var i = 0; i < snap.tabs.length; i++) { if (snap.tabs[i].id === snap.activeTabId) { idx = i; } }
    state.activeTab = state.tabs[idx] ? state.tabs[idx].id : state.tabs[0].id;
    showTab(state.activeTab);
    renderTabs({ instant: true });
    send("shell.session-restored", {
      windowId: snap.windowId, savedAt: snap.savedAt, activeTabId: state.activeTab,
      tabs: state.tabs.map(function (tb) { return { url: tb.url, title: tb.title }; })
    });
    return state.tabs.length;
  }
  function updateSessionInfo() {
    var el = document.getElementById("sessionInfo");
    if (!el) { return; }
    var s = readSession();
    if (!s) { el.textContent = t("settings.sessionNone"); return; }
    var when = new Date(s.savedAt || Date.now());
    el.textContent = t("settings.sessionSaved", { n: s.tabs.length, time: when.toLocaleTimeString(settings.locale) });
  }
  function requestExit() {
    if (settings.exitAsk) { saveSession("exit"); send("shell.window", { action: "close" }); return; }
    var list = document.getElementById("exitSummary");
    if (list) {
      list.innerHTML = state.tabs.map(function (tb) {
        return '<span class="ss-row' + (tb.id === state.activeTab ? " active" : "") + '">' +
          '<span class="tab-fav">' + faviconHtml(tb, 16) + "</span>" +
          "<span>" + esc(tb.title || tb.url) + '</span><span class="ss-url">' + esc(tb.url) + "</span></span>";
      }).join("");
      Icons.hydrate(list);
    }
    var chk = document.getElementById("exitDontAsk");
    if (chk) { chk.checked = false; }
    openDialog("exit");
  }

  /* ------------------------------------------------------------------ *
   * Play Zone: one open zone per window, enforced in-window + by window id
   * localStorage["infinity-shell-playzone"] + BroadcastChannel
   * ------------------------------------------------------------------ */
  var PZ_KEY = "infinity-shell-playzone";
  var PZ_CHANNEL = "infinity-shell-playzone";
  var PZ_PALETTE = ["#0f6cbd", "#7a5af5", "#0f8a6a", "#d97706", "#c42b1c", "#1aa4a0"];
  var playzone = { zones: [], activeId: null, open: false, channel: null, audio: null, claim: 0, remoteGuard: 0, objUrl: null };

  /* playzone: moved to assets/js/parts/playzone.js (loaded on demand).
   * These stubs keep every call site working: the first call fetches the part,
   * queues the call, and the queue replays it as soon as the script lands. */
  function pzById() { return partCall("playzone", "pzById", arguments); }
  function pzActive() { return partCall("playzone", "pzActive", arguments); }
  function pzNewZone() { return partCall("playzone", "pzNewZone", arguments); }
  function pzLoad() { return partCall("playzone", "pzLoad", arguments); }
  function pzSave() { return partCall("playzone", "pzSave", arguments); }
  function pzBroadcast() { return partCall("playzone", "pzBroadcast", arguments); }
  function pzWireChannel() { return partCall("playzone", "pzWireChannel", arguments); }
  function pzOpen() { return partCall("playzone", "pzOpen", arguments); }
  function pzClose() { return partCall("playzone", "pzClose", arguments); }
  function pzToggle() { return partCall("playzone", "pzToggle", arguments); }
  function pzRender() { return partCall("playzone", "pzRender", arguments); }
  function pzGuardText() { return partCall("playzone", "pzGuardText", arguments); }
  /* ------------------------------------------------------------------ *
   * downloads (InfinityViewer's built-in manager)
   * ------------------------------------------------------------------ */
  var downloads = { open: false, dir: "", items: [], error: null, finished: {} };

  /* downloads: moved to assets/js/parts/downloads.js (loaded on demand).
   * These stubs keep every call site working: the first call fetches the part,
   * queues the call, and the queue replays it as soon as the script lands. */
  function dlCommand() { return partCall("downloads", "dlCommand", arguments); }
  function dlOpen() { return partCall("downloads", "dlOpen", arguments); }
  function dlClose() { return partCall("downloads", "dlClose", arguments); }
  function dlToggle() { return partCall("downloads", "dlToggle", arguments); }
  function dlAddFromInput() { return partCall("downloads", "dlAddFromInput", arguments); }
  function dlBytes() { return partCall("downloads", "dlBytes", arguments); }
  function dlRate() { return partCall("downloads", "dlRate", arguments); }
  function dlEta() { return partCall("downloads", "dlEta", arguments); }
  function dlRender() { return partCall("downloads", "dlRender", arguments); }
  function dlSnapshot() { return partCall("downloads", "dlSnapshot", arguments); }

  /* ------------------------------------------------------------------ *
   * reader (a tab that shows a local document) - assets/js/parts/reader.js
   *   The bytes come from the host: shell.openfile raises a native picker,
   *   shell.readfile re-reads a path we already have, and both answer with
   *   host.doc. Nothing here touches the file system.
   * ------------------------------------------------------------------ */
  function buildDoc() { return partCall("reader", "buildDoc", arguments); }
  function openDoc() { return partCall("reader", "openDoc", arguments); }
  function pickDoc() { return partCall("reader", "pickDoc", arguments); }
function reloadDoc() { return partCall("reader", "reloadDoc", arguments); }

  /* ------------------------------------------------------------------ *
   * split parts (assets/js/parts/*.js)
   *   The window chrome used to be a single 122 KB script: every feature was
   *   parsed and executed before the first click could be answered. Feature
   *   code now lives in separate classic scripts that the core fetches the
   *   first time something needs them. A part binds window.__InfinityShellCore
   *   and registers its exports under parts.<name>; the stubs above queue the
   *   call that triggered the load and replay it when the script lands.
   * ------------------------------------------------------------------ */
  var parts = {};
  var partPending = {};
  var partQueue = {};

  function ensurePart(name, cb) {
    if (parts[name]) {
      if (cb) { try { cb(parts[name]); } catch (e) { console.error("[InfinityViewer] part " + name + " callback:", e); } }
      return;
    }
    if (!partQueue[name]) { partQueue[name] = []; }
    if (cb) { partQueue[name].push(cb); }
    if (partPending[name]) { return; }
    partPending[name] = true;
    var el = document.createElement("script");
    el.src = "assets/js/parts/" + name + ".js";
    el.async = true;
    el.onload = function () {
      delete partPending[name];
      var queue = partQueue[name] || [];
      delete partQueue[name];
      queue.forEach(function (fn) {
        try { fn(parts[name]); } catch (e) { console.error("[InfinityViewer] part " + name + ":", e); }
      });
    };
    el.onerror = function () {
      delete partPending[name];
      delete partQueue[name];
      document.documentElement.setAttribute("data-part-error", name);
      toast(t("part.failed", { name: name }));
    };
    (document.head || document.documentElement).appendChild(el);
  }

  function partCall(name, fn, args) {
    if (parts[name]) {
      var f = parts[name][fn];
      if (typeof f === "function") { return f.apply(null, args); }
      return undefined;
    }
    ensurePart(name, function (p) {
      if (p && typeof p[fn] === "function") { p[fn].apply(null, args); }
    });
    return undefined;
  }

  /* Loaded right after the first paint: the menu, the internal pages and the
   * download panel are one click away, so they must not wait for a second
   * round trip when the click arrives. */
  var PRELOAD_PARTS = ["dialogs", "pages", "downloads", "playzone"];
  function preloadParts() { PRELOAD_PARTS.forEach(function (n) { ensurePart(n); }); }

  /* What the parts may use: the same objects and functions the moved code
   * used to close over, so its body runs unchanged. */
  var coreApi = {
    parts: parts, ensurePart: ensurePart, partCall: partCall,
    t: t,
    PROTOCOL: PROTOCOL,
    esc: esc,
    /* getters: these are replaced or cleared at runtime */
    get settings() { return settings; },
    SEARCH_BASE: SEARCH_BASE,
    canWebview: canWebview,
    saveSettings: saveSettings,
    get historyLog() { return historyLog; },
    get collections() { return collections; },
    clearHistory: clearHistory,
    removeHistoryEntry: removeHistoryEntry,
    saveCollection: saveCollection,
    renameCollection: renameCollection,
    removeCollection: removeCollection,
    restoreCollection: restoreCollection,
    host: host,
    send: send,
    activeTab: activeTab,
    hostOf: hostOf,
    renderView: renderView,
    updateFavoriteButton: updateFavoriteButton,
    openUrl: openUrl,
    toast: toast,
    downloads: downloads,
    dlOpen: dlOpen,
    Icons: Icons,
    VERSION: VERSION,
    $: $,
    $all: $all,
    state: state,
    /* a getter, because cacheEls() fills the object in place at boot */
    get els() { return els; },
    applyTheme: applyTheme,
    renderAboutRows: renderAboutRows,
    setSidebar: setSidebar,
    updateSessionInfo: updateSessionInfo,
    uid: uid,
    windowId: windowId,
    PZ_KEY: PZ_KEY,
    PZ_CHANNEL: PZ_CHANNEL,
    PZ_PALETTE: PZ_PALETTE,
    playzone: playzone,
    newTab: newTab,
    closeTab: closeTab,
    showTab: showTab,
    TabAnim: TabAnim,
    renderTabs: renderTabs,
    boot: boot
  };
  window.__InfinityShellCore = coreApi;

  /* ------------------------------------------------------------------ *
   * boot
   * ------------------------------------------------------------------ */
  function params() {
    try { return new URLSearchParams(location.search); } catch (e) { return new URLSearchParams(""); }
  }

  function boot() {
    loadSettings();
    var q = params();
    if (q.get("theme")) { settings.themeMode = q.get("theme"); }
    if (q.get("locale")) { settings.locale = I18n.normalize(q.get("locale")); }
    if (q.get("home")) { settings.home = q.get("home"); }
    if (q.get("sidebar") === "0") { settings.sidebar = false; }
    if (q.get("acrylic") === "0") { settings.acrylic = false; }

    detectHost();
    state.renderIframe = host.kind === "demo";
    if (q.get("render") === "iframe") { state.renderIframe = true; }
    if (q.get("render") === "native") { state.renderIframe = false; }
    cacheEls();
    I18n.setLocale(settings.locale);
    applyI18n();
    Icons.hydrate(document);
    applyTheme(settings.themeMode, { silent: true, noRerender: true });
    applyLocale(settings.locale, { silent: true });
    setSidebar(settings.sidebar);
    wireHostListeners();
    wireEvents();
    window.setTimeout(preloadParts, 0);

    /* One-line boot diagnostic: visible in DevTools and in --enable-logging=stderr runs. */
    if (window.console && console.log) {
      console.log("[InfinityViewer] host=" + host.kind + " api=" + host.api +
        " render=" + (state.renderIframe ? "iframe" : "native") +
        " locale=" + settings.locale + " theme=" + document.documentElement.dataset.theme);
    }

    Log.listeners.push(logLine);

    /* No fixed home page: without ?url/?app the shell always opens the locally
     * rendered new tab page, or restores the saved session when enabled. */
    var explicit = q.get("url") || (q.get("app") ? "inc://" + q.get("app") : null);
    /* fallback= is the shell's first-launch page, not an explicit request:
     * treating it as explicit would disable session restore on every ordinary
     * launch. It is not named home= because that parameter sets the user's
     * configured home page. */
    var homeUrl = explicit || q.get("fallback") || "about:home";
    var snap = (explicit || q.get("tabs")) ? null : (settings.restoreSession ? readSession() : null);
    if (snap && snap.tabs.length && snap.tabs.every(function (x) { return /^(about:home|about:newtab)$/i.test(x.url || ""); })) {
      snap = null;                                    // session was only NTPs: still show the NTP
      window.setTimeout(function () { toast(t("toast.newTabOnly")); }, 500);
    }
    var opener = null;
    if (snap) {
      /* The bundled UI is served from a loopback port that changes every
       * launch; a restored tab pointing at the old port would be a dead page,
       * so those tabs are re-pointed at this launch's server. */
      var homeBase = q.get("fallback") || "";
      if (homeBase) {
        if (!/\/$/.test(homeBase)) { homeBase += "/"; }
        snap.tabs.forEach(function (st) {
          if (/^http:\/\/127\.0\.0\.1:\d+\//i.test(st.url || "")) {
            st.url = homeBase;
            st.frameUrl = homeBase;
          }
        });
      }
      var restored = restoreSession(snap);
      window.setTimeout(function () { toast(t("toast.sessionRestored", { n: restored })); }, 500);
    } else {
      opener = newTab(homeUrl);
    }

    var extra = parseInt(q.get("tabs") || "1", 10);
    if (extra > 1 && !snap) {
      var pool = APPS.filter(function (a) { return !opener || a.url !== opener.url; });
      for (var i = 0; i < extra - 1 && i < pool.length; i++) { newTab(pool[i].url, { activate: false }); }
      renderTabs(); renderSidebar();
    }

    if (q.get("devtools") === "1") { setDevtools(true, "protocol"); }
    if (q.get("log") === "1") { logFrame("to-shell", "host.info", { note: "screenshot fixture" }); }

    send("shell.ready", {
      version: VERSION, protocol: PROTOCOL, locale: settings.locale,
      theme: document.documentElement.dataset.theme, host: host.kind, ua: navigator.userAgent
    });
    send("shell.content-rect", rectPayload());
    send("viewer.apps", {});
    renderHostInfo();

    /* Play Zone is a split part: load it, then replay the steps that used to
     * run inline (restore zones, open the last one, wire the cross-window channel). */
    ensurePart("playzone", function (p) {
      p.boot();
      if (playzone.open) { p.pzOpen(playzone.activeId); } else { p.pzGuardText(); }
      if (q.get("playzone") === "1") { p.pzOpen(playzone.activeId); }   // screenshot / host-test hook
    });
    updateSessionInfo();
    window.addEventListener("beforeunload", function () { saveSession("beforeunload"); });
    window.addEventListener("pagehide", function () { saveSession("pagehide"); });
    document.addEventListener("visibilitychange", function () {
      if (document.visibilityState === "hidden") { saveSession("hidden"); }
    });

    // Downloads: the host owns the queue, so the panel starts from its snapshot.
    dlCommand("list");
    if (q.get("downloads") === "1") { dlOpen(); }   // screenshot / host-test hook

    if (q.get("anim-demo") === "1") { startAnimDemo(q); }
    else if (q.get("anim-probe") === "1") { window.setTimeout(writeAnimProbe, 700); }

    window.__InfinityShell = {
      version: VERSION, protocol: PROTOCOL, state: state, settings: settings,
      send: send, emit: hostEmit, open: openUrl, navigate: function (u) { navigate(activeTab(), u); },
      saveSettings: saveSettings,
      close: function (id) { closeTab(id || state.activeTab); }, toast: toast,
      reopen: reopenClosedTab,
      closed: { list: function () { return closedStack.slice(); }, max: CLOSED_MAX },
      setTheme: function (m) { applyTheme(m); }, setLocale: function (l) { applyLocale(l); },
      session: {
        save: saveSession, read: readSession, clear: clearSession, restore: restoreSession,
        key: SESSION_KEY, windowId: windowId, snapshot: sessionSnapshot
      },
      playzone: {
        open: pzOpen, close: pzClose, toggle: pzToggle, create: pzNewZone,
        render: pzRender,
        state: playzone, key: PZ_KEY
      },
      history: {
        list: function () { return historyLog.slice(); }, clear: clearHistory, record: recordHistory,
        key: HISTORY_KEY, max: HISTORY_MAX
      },
      favorites: {
        list: function () { return settings.favorites.slice(); }, has: isFavorite, toggle: toggleFavorite
      },
      collections: {
        list: function () { return collections.slice(); }, save: saveCollection, rename: renameCollection,
        remove: removeCollection, restore: restoreCollection, key: COLL_KEY
      },
      reader: {
        open: openDoc, pick: pickDoc, reload: reloadDoc,
        /* the probe cannot click a native dialog, so it asks the host to read
         * a path it already knows - the same frame the picker answers with */
        request: function (p) { send("shell.readfile", { path: String(p || "") }); },
        tabs: function () { return state.tabs.filter(function (tb) { return tb.kind === "doc"; }); }
      },
      print: printActive,
      downloads: {
        open: dlOpen, close: dlClose, toggle: dlToggle,
        add: function (u) { dlCommand("start", { url: String(u || "") }); },
        command: dlCommand, render: dlRender,
        state: downloads
      },
      log: function () { return Log.items.slice(); },
      anim: {
        get phases() { return parts.anim ? parts.anim.ANIM_PHASES : ["newtab", "close", "switch", "drag"]; },
        get state() { return parts.anim ? parts.anim.animDemo : null; },
        run: function (name) { return partCall("anim", "demoPhase", arguments); },
        step: function () { return partCall("anim", "animStep", arguments); },
        freeze: function (at) { return partCall("anim", "freezeAnim", arguments); },
        probe: function () { return partCall("anim", "writeAnimProbe", arguments); },
        start: function () { return partCall("anim", "animStep", arguments); },
        stop: function () { if (parts.anim) { window.clearTimeout(parts.anim.animDemo.timer); } }
      },
      parts: {
        loaded: parts,
        load: ensurePart,
        preload: preloadParts,
        pending: function () { return Object.keys(partPending); },
        call: partCall
      }
    };
  }

  /* Diagnostics: a boot failure becomes visible to the host (data-boot-error). */
  function bootSafe() {
    try { boot(); }
    catch (err) {
      document.documentElement.setAttribute("data-boot-error", String(err && err.message || err));
      if (window.console && console.error) { console.error("[InfinityViewer] boot failed:", err); }
    }
  }
  window.addEventListener("error", function (e) {
    document.documentElement.setAttribute("data-js-error", String(e.message || "error"));
  });

  if (document.readyState === "loading") { document.addEventListener("DOMContentLoaded", bootSafe); }
  else { bootSafe(); }
})();
