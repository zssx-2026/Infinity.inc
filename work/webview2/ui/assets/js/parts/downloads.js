/* =====================================================================
 * InfinityViewer shell part: downloads
 *
 * Split out of assets/js/shell.js so the window can paint without
 * parsing every feature at startup. shell.js publishes window.__InfinityShellCore
 * before any part loads; the bindings below give the moved code the same
 * local names it had inside the core closure, so its body is unchanged.
 * ===================================================================== */
(function () {
  "use strict";
  var api = window.__InfinityShellCore;
  if (!api || !api.parts) { throw new Error("shell part 'downloads' loaded before the core"); }
  var Icons = api.Icons;
  var t = api.t;
  var esc = api.esc;
  var send = api.send;
  var els = api.els;
  var hostOf = api.hostOf;
  var toast = api.toast;
  var downloads = api.downloads;
  function dlCommand(action, extra) {
    var p = { action: action };
    if (extra) { Object.keys(extra).forEach(function (k) { p[k] = extra[k]; }); }
    send("viewer.download", p);
  }
  function dlOpen() {
    downloads.open = true;
    if (els.dlpanel) { els.dlpanel.hidden = false; }
    dlCommand("list");
    dlRender();
  }
  function dlClose() {
    downloads.open = false;
    if (els.dlpanel) { els.dlpanel.hidden = true; }
  }
  function dlToggle() { if (downloads.open) { dlClose(); } else { dlOpen(); } }
  function dlAddFromInput() {
    var url = String(els.dlUrl && els.dlUrl.value || "").trim();
    if (!/^https?:\/\//i.test(url)) { toast(t("dl.badUrl")); return; }
    dlCommand("start", { url: url });
    els.dlUrl.value = "";
    toast(t("dl.addedToast", { name: hostOf(url) }));
  }
  function dlBytes(n) {
    n = Number(n) || 0;
    if (n < 1024) { return n + " B"; }
    var units = ["KB", "MB", "GB", "TB"], i = -1;
    do { n /= 1024; i++; } while (n >= 1024 && i < units.length - 1);
    return (n >= 100 ? n.toFixed(0) : n.toFixed(1)) + " " + units[i];
  }
  function dlRate(n) { return dlBytes(n) + "/s"; }
  function dlEta(sec) {
    if (sec == null || !isFinite(sec)) { return ""; }
    sec = Math.max(0, Math.round(sec));
    var m = Math.floor(sec / 60), s = sec % 60;
    return m > 0 ? m + "m " + s + "s" : s + "s";
  }
  function dlRender() {
    if (!els.dlList) { return; }
    if (els.dlDir) { els.dlDir.textContent = downloads.dir || "—"; }
    var items = downloads.items || [];
    var active = 0, speed = 0;
    items.forEach(function (it) {
      if (it.status === "running") { active += 1; speed += it.speed || 0; }
      if (it.status === "done" && !downloads.finished[it.id]) {
        downloads.finished[it.id] = true;
        toast(t("dl.doneToast", { name: it.name }));
      }
    });
    if (els.dlBadge) {
      els.dlBadge.hidden = active === 0;
      els.dlBadge.textContent = String(active);
    }
    if (els.dlSummary) {
      els.dlSummary.textContent = items.length
        ? t("dl.summary", { n: String(items.length), speed: speed ? dlRate(speed) : "\u2014" }) : "";
    }
    if (!items.length) {
      els.dlList.innerHTML = '<div class="dl-empty">' + esc(t("dl.empty")) + "</div>";
      return;
    }
    els.dlList.innerHTML = items.map(function (it) {
      var pct = it.total ? Math.min(100, Math.round(it.received * 100 / it.total)) : 0;
      var cls = it.status === "done" ? " done" : (it.status === "error" ? " error" : "");
      var meta = dlBytes(it.received) + (it.total ? " / " + dlBytes(it.total) : "");
      if (it.status === "running") {
        meta += " \u00b7 " + dlRate(it.speed || 0) + (it.eta != null ? " \u00b7 " + dlEta(it.eta) : "");
      }
      if (it.connections > 1 && it.status !== "done") { meta += " \u00b7 " + t("dl.segments", { n: String(it.connections) }); }
      if (it.error) { meta += " \u00b7 " + esc(it.error); }
      var actions = "";
      if (it.status === "running") {
        actions += '<button class="dl-btn" data-dl-action="pause" data-dl-id="' + esc(it.id) + '">' + esc(t("dl.pause")) + "</button>";
      }
      if (it.status === "paused" || it.status === "error" || it.status === "queued") {
        actions += '<button class="dl-btn" data-dl-action="resume" data-dl-id="' + esc(it.id) + '">' + esc(t("dl.resume")) + "</button>";
      }
      if (it.status === "done") {
        actions += '<button class="dl-btn" data-dl-action="open" data-dl-id="' + esc(it.id) + '">' + esc(t("dl.open")) + "</button>";
      } else {
        actions += '<button class="dl-btn" data-dl-action="cancel" data-dl-id="' + esc(it.id) + '">' + esc(t("dl.cancel")) + "</button>";
      }
      actions += '<button class="dl-btn" data-dl-action="remove" data-dl-id="' + esc(it.id) + '">' + esc(t("dl.remove")) + "</button>";
      return '<div class="dl-item' + cls + '">' +
        '<div class="dl-top"><span class="dl-name" title="' + esc(it.url) + '">' + esc(it.name) + "</span>" +
        '<span class="dl-status">' + esc(t("dl.status." + it.status)) + "</span></div>" +
        '<div class="dl-bar"><i style="width:' + pct + '%"></i></div>' +
        '<div class="dl-meta"><span>' + meta + '</span><span class="dl-actions">' + actions + "</span></div></div>";
    }).join("");
    Icons.hydrate(els.dlList);
  }
  function dlSnapshot(p) {
    downloads.dir = (p && p.dir) || downloads.dir;
    downloads.items = (p && p.items) || [];
    if (p && p.error) { downloads.error = p.error; toast(p.error); }
    dlRender();
  }

  api.parts.downloads = { dlCommand: dlCommand, dlOpen: dlOpen, dlClose: dlClose, dlToggle: dlToggle, dlAddFromInput: dlAddFromInput, dlBytes: dlBytes, dlRate: dlRate, dlEta: dlEta, dlRender: dlRender, dlSnapshot: dlSnapshot };
})();
