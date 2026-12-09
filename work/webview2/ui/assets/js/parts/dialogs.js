/* =====================================================================
 * InfinityViewer shell part: dialogs
 *
 * Split out of assets/js/shell.js so the window can paint without
 * parsing every feature at startup. shell.js publishes window.__InfinityShellCore
 * before any part loads; the bindings below give the moved code the same
 * local names it had inside the core closure, so its body is unchanged.
 * ===================================================================== */
(function () {
  "use strict";
  var api = window.__InfinityShellCore;
  if (!api || !api.parts) { throw new Error("shell part 'dialogs' loaded before the core"); }
  var Icons = api.Icons;
  var t = api.t;
  var VERSION = api.VERSION;
  var PROTOCOL = api.PROTOCOL;
  var $ = api.$;
  var $all = api.$all;
  var esc = api.esc;
  var settings = api.settings;
  var host = api.host;
  var state = api.state;
  var els = api.els;
  var applyTheme = api.applyTheme;
  var renderAboutRows = api.renderAboutRows;
  var setSidebar = api.setSidebar;
  var updateSessionInfo = api.updateSessionInfo;
  function toggleMenu(force) {
    var open = force === undefined ? els.menu.hidden : force;
    els.menu.hidden = !open;
    state.menuOpen = open;
    if (open) { Icons.hydrate(els.menu); }
  }

  function openDialog(name) {
    toggleMenu(false);
    els.overlay.hidden = false;
    $("#dialog-settings").hidden = name !== "settings";
    $("#dialog-about").hidden = name !== "about";
    $("#dialog-exit").hidden = name !== "exit";
    state.dialog = name;
    Icons.hydrate(els.overlay);
    if (name === "about") { renderAboutRows(); }
    /* "Next start restores them" is only true while session restore is on. */
    if (name === "exit" && els.exitBody) {
      els.exitBody.textContent = t(settings.restoreSession ? "exit.body" : "exit.bodyNoRestore");
    }
    if (name === "settings") {
      $("#setHome").value = settings.home;
      $("#setAcrylic").checked = !!settings.acrylic;
      $("#setSidebar").checked = !!settings.sidebar;
      $("#setRestore").checked = !!settings.restoreSession;
      $("#setExitAsk").checked = !!settings.exitAsk;
      updateSessionInfo();
      applyTheme(settings.themeMode, { silent: true, noRerender: true });
    }
  }
  function closeDialog() {
    els.overlay.hidden = true;
    state.dialog = null;
  }
  function renderHostInfo() {
    if (!els.hostDl) { return; }
    var rect = els.content ? els.content.getBoundingClientRect() : { x: 0, y: 0, width: 0, height: 0 };
    var rows = [
      ["host.mode", host.kind],
      ["host.api", host.api],
      ["protocol", PROTOCOL],
      ["shell.version", VERSION],
      ["engine", host.info && host.info.engine || "Chromium Trim"],
      ["host.forced", host.forced || "(auto)"],
      ["content.rect", Math.round(rect.x) + "," + Math.round(rect.y) + " " + Math.round(rect.width) + "x" + Math.round(rect.height)],
      ["tabs", state.tabs.length + " (" + state.tabs.filter(function (x) { return x.loading; }).length + " loading)"],
      ["locale", settings.locale],
      ["theme", document.documentElement.dataset.theme + " (" + settings.themeMode + ")"],
      ["ua", navigator.userAgent]
    ];
    els.hostDl.innerHTML = rows.map(function (r) {
      return "<dt>" + esc(r[0]) + "</dt><dd>" + esc(r[1]) + "</dd>";
    }).join("");
  }

  function setDevtools(open, which) {
    state.devtoolsOpen = !!open;
    els.devtools.hidden = !open;
    if (which) { state.devtoolsTab = which; }
    $all(".dt-tab").forEach(function (b) { b.classList.toggle("active", b.dataset.dt === state.devtoolsTab); });
    $("#dtPaneProtocol").hidden = state.devtoolsTab !== "protocol";
    $("#dtPaneHost").hidden = state.devtoolsTab !== "host";
    if (open && state.devtoolsTab === "host") { renderHostInfo(); }
  }

  api.parts.dialogs = { toggleMenu: toggleMenu, openDialog: openDialog, closeDialog: closeDialog, renderHostInfo: renderHostInfo, setDevtools: setDevtools };
})();
