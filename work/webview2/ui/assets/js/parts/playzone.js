/* =====================================================================
 * InfinityViewer shell part: playzone
 *
 * Split out of assets/js/shell.js so the window can paint without
 * parsing every feature at startup. shell.js publishes window.__InfinityShellCore
 * before any part loads; the bindings below give the moved code the same
 * local names it had inside the core closure, so its body is unchanged.
 * ===================================================================== */
(function () {
  "use strict";
  var api = window.__InfinityShellCore;
  if (!api || !api.parts) { throw new Error("shell part 'playzone' loaded before the core"); }
  var t = api.t;
  var $ = api.$;
  var $all = api.$all;
  var esc = api.esc;
  var uid = api.uid;
  var els = api.els;
  var toast = api.toast;
  var windowId = api.windowId;
  var PZ_KEY = api.PZ_KEY;
  var PZ_CHANNEL = api.PZ_CHANNEL;
  var PZ_PALETTE = api.PZ_PALETTE;
  var playzone = api.playzone;
  function pzById(id) {
    for (var i = 0; i < playzone.zones.length; i++) { if (playzone.zones[i].id === id) { return playzone.zones[i]; } }
    return null;
  }
  function pzActive() { return pzById(playzone.activeId); }
  function pzNewZone(name) {
    var i = playzone.zones.length;
    var z = {
      id: uid("pz"), name: name || t("playzone.title") + " " + (i + 1),
      theme: "system", primary: PZ_PALETTE[i % PZ_PALETTE.length], accent: "#4cc2ff", bg: "#101418"
    };
    playzone.zones.push(z);
    return z;
  }
  function pzLoad() {
    try {
      var raw = localStorage.getItem(PZ_KEY);
      if (raw) {
        var d = JSON.parse(raw);
        if (d && d.v === 1) {
          playzone.zones = d.zones || [];
          playzone.activeId = d.activeId || null;
          playzone.open = !!d.open && !!playzone.activeId;
        }
      }
    } catch (e) { /* ignore */ }
    if (!playzone.zones.length) { pzNewZone(); }
  }
  function pzSave() {
    var payload = { v: 1, zones: playzone.zones, activeId: playzone.activeId, open: playzone.open,
      windowId: windowId(), activeWindow: playzone.open ? windowId() : null, updatedAt: Date.now() };
    try { localStorage.setItem(PZ_KEY, JSON.stringify(payload)); } catch (e) { /* ignore */ }
    return payload;
  }
  function pzBroadcast(kind) {
    playzone.claim = Date.now();
    try {
      if (playzone.channel) {
        playzone.channel.postMessage({ channel: PZ_CHANNEL, kind: kind, windowId: windowId(),
          zoneId: playzone.activeId, open: playzone.open, ts: playzone.claim });
      }
    } catch (e) { /* BroadcastChannel unavailable */ }
  }
  function pzWireChannel() {
    try {
      if (typeof BroadcastChannel === "function") {
        playzone.channel = new BroadcastChannel(PZ_CHANNEL);
        playzone.channel.onmessage = function (ev) {
          var m = ev.data || {};
          if (m.windowId === windowId() && m.ts > playzone.claim) {
            /* another instance claims this window id: keep at most one zone per window */
            if (playzone.open) { pzClose(true); playzone.remoteGuard += 1; toast(t("playzone.dupWindow")); }
            playzone.claim = m.ts;
          } else if (m.kind === "closed" && playzone.open && !els.playzone.hidden) {
            pzGuardText();
          }
        };
      }
    } catch (e) { /* ignore */ }
    window.addEventListener("storage", function (ev) {
      if (ev.key === PZ_KEY) { pzGuardText(); }
    });
  }
  function pzOpen(id) {
    var z = pzById(id) || pzActive() || playzone.zones[0] || pzNewZone();
    if (playzone.open && playzone.activeId && playzone.activeId !== z.id) {
      /* switching: close the previous zone first - never two in one window */
      playzone.open = false;
    }
    playzone.activeId = z.id;
    playzone.open = true;
    els.playzone.hidden = false;
    els.playzone.classList.remove("pz-flash");
    void els.playzone.offsetWidth;
    els.playzone.classList.add("pz-flash");
    document.documentElement.setAttribute("data-pz-open", "1");
    pzRender();
    pzSave();
    pzBroadcast("claim");
    return z;
  }
  function pzClose(silent) {
    playzone.open = false;
    if (els.playzone) { els.playzone.hidden = true; }
    document.documentElement.removeAttribute("data-pz-open");
    pzSave();
    pzBroadcast("closed");
    pzGuardText();
    if (!silent) { toast(t("playzone.closed")); }
  }
  function pzToggle() { if (playzone.open) { pzClose(); } else { pzOpen(playzone.activeId); } }
  function pzRender() {
    var z = pzActive();
    if (!z || !els.playzone) { return; }
    var sysLight = !!(window.matchMedia && window.matchMedia("(prefers-color-scheme: light)").matches);
    var eff = z.theme === "system" ? (sysLight ? "light" : "dark") : z.theme;
    els.playzone.dataset.pzTheme = eff;
    els.playzone.style.setProperty("--pz-primary", z.primary);
    els.playzone.style.setProperty("--pz-accent", z.accent);
    els.playzone.style.setProperty("--pz-bg", z.bg);
    els.pzSelect.innerHTML = playzone.zones.map(function (x) {
      return '<option value="' + esc(x.id) + '"' + (x.id === z.id ? " selected" : "") + ">" + esc(x.name) + "</option>";
    }).join("");
    els.pzName.value = z.name;
    els.pzPrimary.value = z.primary;
    els.pzAccent.value = z.accent;
    els.pzBg.value = z.bg;
    $all("#pzTheme button").forEach(function (b) { b.classList.toggle("active", b.dataset.pzTheme === z.theme); });
    els.pzPreviewTile.style.background = "linear-gradient(140deg," + z.primary + "," + z.accent + ")";
    els.pzPreviewName.textContent = z.name;
    els.pzPreviewMeta.textContent = z.theme + " · " + z.primary;
    pzGuardText();
  }
  function pzGuardText() {
    var el = document.getElementById("pzGuardText");
    var pill = document.getElementById("pzGuardPill");
    var n = playzone.open ? 1 : 0;
    document.documentElement.setAttribute("data-pz-count", String(n));
    if (el) {
      el.textContent = t("playzone.guard", { win: windowId().slice(-6), n: String(n) }) +
        (playzone.remoteGuard ? " · dup-closed:" + playzone.remoteGuard : "");
    }
    if (pill) { pill.textContent = n + "/1"; pill.classList.toggle("live", n === 1); }
    var badge = document.getElementById("pzBadge");
    if (badge) { badge.hidden = playzone.zones.length < 1; badge.textContent = String(n || playzone.zones.length); }
  }

  function pzBoot() {
    pzLoad();
    pzWireChannel();
  }

  api.parts.playzone = { boot: pzBoot,  pzById: pzById, pzActive: pzActive, pzNewZone: pzNewZone, pzLoad: pzLoad, pzSave: pzSave, pzBroadcast: pzBroadcast, pzWireChannel: pzWireChannel, pzOpen: pzOpen, pzClose: pzClose, pzToggle: pzToggle, pzRender: pzRender, pzGuardText: pzGuardText };
})();
