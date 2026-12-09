/* =====================================================================
 * InfinityViewer shell part: pages
 *
 * Split out of assets/js/shell.js so the window can paint without
 * parsing every feature at startup. shell.js publishes window.__InfinityShellCore
 * before any part loads; the bindings below give the moved code the same
 * local names it had inside the core closure, so its body is unchanged.
 * ===================================================================== */
(function () {
  "use strict";
  var api = window.__InfinityShellCore;
  if (!api || !api.parts) { throw new Error("shell part 'pages' loaded before the core"); }
  var t = api.t;
  var PROTOCOL = api.PROTOCOL;
  var esc = api.esc;
  var settings = api.settings;
  var SEARCH_BASE = api.SEARCH_BASE;
  var canWebview = api.canWebview;
  var saveSettings = api.saveSettings;
  var historyLog = api.historyLog;
  var collections = api.collections;
  var clearHistory = api.clearHistory;
  var removeHistoryEntry = api.removeHistoryEntry;
  var saveCollection = api.saveCollection;
  var renameCollection = api.renameCollection;
  var removeCollection = api.removeCollection;
  var restoreCollection = api.restoreCollection;
  var host = api.host;
  var send = api.send;
  var activeTab = api.activeTab;
  var hostOf = api.hostOf;
  var renderView = api.renderView;
  var updateFavoriteButton = api.updateFavoriteButton;
  var openUrl = api.openUrl;
  var toast = api.toast;
  var downloads = api.downloads;
  var dlOpen = api.dlOpen;
  /* ------------------------------------------------------------------ *
   * internal pages: about:history / about:favorites / about:collections
   *   这三个页面的内容全在本机：历史与集锦存在 localStorage，收藏存在设置里。
   *   没有它们，菜单里的「历史记录/收藏夹/集锦」就只是弹一条提示的假按钮。
   * ------------------------------------------------------------------ */
  function fmtTime(ts) {
    try {
      return new Intl.DateTimeFormat(settings.locale, {
        month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit"
      }).format(new Date(ts));
    } catch (e) { return new Date(ts).toISOString().slice(5, 16).replace("T", " "); }
  }

  function internalRow(opts) {
    var row = document.createElement("div");
    row.className = "internal-row";
    var open = document.createElement("button");
    open.type = "button";
    open.className = "internal-open";
    open.innerHTML =
      '<span class="internal-row-title">' + esc(opts.title || hostOf(opts.url)) + "</span>" +
      '<span class="internal-row-url">' + esc(opts.url) + "</span>" +
      (opts.meta ? '<span class="internal-row-meta">' + esc(opts.meta) + "</span>" : "");
    open.addEventListener("click", function () { openUrl(opts.url, "current"); });
    row.appendChild(open);
    if (opts.actionLabel) {
      var act = document.createElement("button");
      act.type = "button";
      act.className = "internal-act";
      act.textContent = opts.actionLabel;
      act.addEventListener("click", function () { opts.onAction(); });
      row.appendChild(act);
    }
    return row;
  }

  /* 内置能力清单：这里的每一项都读真实状态（队列长度、历史条数、webview 可用性），
   * 不是一张写死的宣传表；第三方扩展目前确实不支持，就直说。 */
  function builtinFeatures() {
    var dlItems = (downloads && downloads.items) ? downloads.items.length : 0;
    var doneItems = (downloads && downloads.items)
      ? downloads.items.filter(function (i) { return i.status === "done"; }).length : 0;
    return [
      {
        nameKey: "ext.dl", url: "about:downloads",
        meta: t("ext.dlMeta", { n: dlItems, done: doneItems }),
        actionLabel: t("ext.open"),
        onAction: function () { dlOpen(); }
      },
      {
        nameKey: "ext.history", url: "about:history",
        meta: t("ext.count", { n: historyLog.length }),
        actionLabel: t("ext.open"),
        onAction: function () { openUrl("about:history", "current"); }
      },
      {
        nameKey: "ext.fav", url: "about:favorites",
        meta: t("ext.count", { n: settings.favorites.length }),
        actionLabel: t("ext.open"),
        onAction: function () { openUrl("about:favorites", "current"); }
      },
      {
        nameKey: "ext.col", url: "about:collections",
        meta: t("ext.count", { n: collections.length }),
        actionLabel: t("ext.open"),
        onAction: function () { openUrl("about:collections", "current"); }
      },
      {
        nameKey: "ext.web", url: "about:profile",
        meta: canWebview() ? t("ext.on") : t("ext.off"),
        actionLabel: t("ext.open"),
        onAction: function () { openUrl("about:profile", "current"); }
      },
      {
        nameKey: "ext.search", url: "about:profile",
        meta: SEARCH_BASE.indexOf("bing.com") >= 0 ? "Bing" : SEARCH_BASE,
        actionLabel: t("ext.open"),
        onAction: function () { openUrl("about:profile", "current"); }
      }
    ];
  }

  /* 个人资料：只写本机 localStorage。没有任何账号后端，所以这里能改的
   * 就是名字与头像色，其余一律是如实展示的运行时事实。 */
  function buildProfile() {
    var pf = settings.profile || (settings.profile = { name: "", color: "blue" });
    var box = document.createElement("div");
    box.className = "profile";

    var field = document.createElement("div");
    field.className = "profile-field";
    var label = document.createElement("label");
    label.textContent = t("pf.name");
    var input = document.createElement("input");
    input.type = "text";
    input.className = "profile-input";
    input.id = "pfName";
    input.maxLength = 40;
    input.value = pf.name || "";
    input.placeholder = t("pf.nameHint");
    var save = document.createElement("button");
    save.type = "button";
    save.className = "btn primary";
    save.id = "pfSave";
    save.textContent = t("pf.save");
    save.addEventListener("click", function () {
      settings.profile = { name: String(input.value || "").trim(), color: (settings.profile || {}).color || "blue" };
      saveSettings();
      toast(t("pf.saved"));
      renderView(activeTab());
    });
    field.appendChild(label);
    field.appendChild(input);
    field.appendChild(save);

    var colors = document.createElement("div");
    colors.className = "profile-field";
    var clabel = document.createElement("label");
    clabel.textContent = t("pf.color");
    var swatches = document.createElement("div");
    swatches.className = "profile-colors";
    ["blue", "green", "amber", "violet", "slate"].forEach(function (c) {
      var sw = document.createElement("button");
      sw.type = "button";
      sw.className = "profile-swatch" + (pf.color === c ? " active" : "");
      sw.dataset.color = c;
      sw.style.background = "var(--accent-" + c + ", #4b8bf5)";
      sw.addEventListener("click", function () {
        settings.profile = { name: (settings.profile || {}).name || "", color: c };
        saveSettings();
        renderView(activeTab());
      });
      swatches.appendChild(sw);
    });
    colors.appendChild(clabel);
    colors.appendChild(swatches);

    box.appendChild(field);
    box.appendChild(colors);

    [
      [t("pf.host"), host.kind === "demo" ? t("status.demo") : host.kind],
      [t("pf.engine"), (host.info && host.info.engine) || host.api],
      [t("pf.protocol"), PROTOCOL],
      [t("pf.locale"), settings.locale],
      [t("pf.theme"), settings.themeMode]
    ].forEach(function (pair) {
      var row = document.createElement("div");
      row.className = "profile-fact";
      row.innerHTML = '<span class="profile-key">' + esc(pair[0]) + '</span><span class="profile-val">' + esc(pair[1]) + "</span>";
      box.appendChild(row);
    });

    var note = document.createElement("p");
    note.className = "internal-empty";
    note.textContent = t("pf.local");
    box.appendChild(note);
    return box;
  }

  function buildInternal(tab) {
    var wrap = document.createElement("div");
    wrap.className = "internal";
    var head = document.createElement("div");
    head.className = "internal-head";
    var list = document.createElement("div");
    list.className = "internal-list";

    var title = tab.kind === "history" ? t("hist.title")
      : tab.kind === "favorites" ? t("fav.title")
        : tab.kind === "collections" ? t("col.title")
          : tab.kind === "profile" ? t("pf.title") : t("ext.title");
    var count = tab.kind === "history" ? historyLog.length
      : tab.kind === "favorites" ? settings.favorites.length
        : tab.kind === "collections" ? collections.length
          : tab.kind === "profile" ? 1 : builtinFeatures().length;
    head.innerHTML = "<h1>" + esc(title) + '</h1><span class="internal-count">' + esc(t("internal.count", { n: count })) + "</span>";

    function rerender() { renderView(tab); }

    if (tab.kind === "history") {
      var search = document.createElement("input");
      search.type = "search";
      search.className = "internal-search";
      search.placeholder = t("hist.search");
      search.addEventListener("input", function () { paint(search.value); });
      head.appendChild(search);
      if (historyLog.length) {
        var clear = document.createElement("button");
        clear.type = "button";
        clear.className = "btn";
        clear.textContent = t("hist.clear");
        clear.addEventListener("click", function () { clearHistory(); toast(t("hist.cleared")); rerender(); });
        head.appendChild(clear);
      }
      var paint = function (needle) {
        list.innerHTML = "";
        var q = String(needle || "").trim().toLowerCase();
        var rows = historyLog.filter(function (h) {
          return !q || (h.url + " " + (h.title || "")).toLowerCase().indexOf(q) >= 0;
        });
        if (!rows.length) {
          list.innerHTML = '<p class="internal-empty">' + esc(q ? t("hist.noMatch") : t("hist.empty")) + "</p>";
          return;
        }
        rows.slice(0, 300).forEach(function (h) {
          list.appendChild(internalRow({
            url: h.url, title: h.title, meta: fmtTime(h.ts),
            actionLabel: t("hist.remove"),
            onAction: function () {
              removeHistoryEntry(h.url, h.ts);
              toast(t("hist.removed"));
              paint(needle);
            }
          }));
        });
      };
      paint("");
    } else if (tab.kind === "favorites") {
      if (!settings.favorites.length) {
        list.innerHTML = '<p class="internal-empty">' + esc(t("fav.empty")) + "</p>";
      } else {
        settings.favorites.forEach(function (fav) {
          list.appendChild(internalRow({
            url: fav.url,
            title: fav.labelKey ? t(fav.labelKey) : (fav.label || hostOf(fav.url)),
            actionLabel: t("fav.remove"),
            onAction: function () {
              settings.favorites = settings.favorites.filter(function (f) { return f.url !== fav.url; });
              saveSettings();
              updateFavoriteButton();
              send("shell.favorite", { url: fav.url, active: false });
              rerender();
            }
          }));
        });
      }
    } else if (tab.kind === "profile") {
      list.appendChild(buildProfile());
    } else if (tab.kind === "extensions") {
      builtinFeatures().forEach(function (f) {
        list.appendChild(internalRow({
          url: f.url,
          title: t(f.nameKey),
          meta: f.meta,
          actionLabel: f.actionLabel,
          onAction: f.onAction
        }));
      });
      var note = document.createElement("p");
      note.className = "internal-empty";
      note.textContent = t("ext.note");
      list.appendChild(note);
    } else {
      var save = document.createElement("button");
      save.type = "button";
      save.className = "btn primary";
      save.textContent = t("col.save");
      save.addEventListener("click", function () {
        var col = saveCollection("");
        toast(col ? t("col.saved", { n: col.tabs.length }) : t("col.nothing"));
        rerender();
      });
      head.appendChild(save);
      if (!collections.length) {
        list.innerHTML = '<p class="internal-empty">' + esc(t("col.empty")) + "</p>";
      } else {
        collections.forEach(function (col) {
          var row = document.createElement("div");
          row.className = "internal-row";
          var open = document.createElement("button");
          open.type = "button";
          open.className = "internal-open";
          open.innerHTML =
            '<span class="internal-row-title">' + esc(col.name) + "</span>" +
            '<span class="internal-row-url">' + esc(t("col.meta", { n: col.tabs.length })) + "</span>" +
            '<span class="internal-row-meta">' + esc(fmtTime(col.ts)) + "</span>";
          open.addEventListener("click", function () {
            var n = restoreCollection(col.id);
            toast(t("col.restored", { n: n }));
          });
          row.appendChild(open);
          var ren = document.createElement("button");
          ren.type = "button";
          ren.className = "internal-act";
          ren.setAttribute("data-col-rename", col.id);
          ren.textContent = t("col.rename");
          ren.addEventListener("click", function () {
            var titleEl = open.querySelector(".internal-row-title");
            if (!titleEl || !titleEl.parentNode) { return; }
            var input = document.createElement("input");
            input.type = "text";
            input.className = "internal-input";
            input.setAttribute("data-col-input", col.id);
            input.value = col.name;
            titleEl.parentNode.replaceChild(input, titleEl);
            input.focus();
            input.select();
            var done = false;
            var commit = function (keep) {
              if (done) { return; }
              done = true;
              var val = input.value;
              if (input.parentNode) { input.parentNode.removeChild(input); }
              if (keep) {
                var hit = renameCollection(col.id, val);
                if (hit) { toast(t("col.renamed", { name: hit.name })); } else { toast(t("col.renameEmpty")); }
              }
              rerender();
            };
            input.addEventListener("keydown", function (ev) {
              if (ev.key === "Enter") { ev.preventDefault(); commit(true); }
              else if (ev.key === "Escape") { ev.preventDefault(); commit(false); }
            });
            input.addEventListener("blur", function () { commit(true); });
          });
          row.appendChild(ren);
          var del = document.createElement("button");
          del.type = "button";
          del.className = "internal-act";
          del.textContent = t("col.remove");
          del.addEventListener("click", function () { removeCollection(col.id); rerender(); });
          row.appendChild(del);
          list.appendChild(row);
        });
      }
    }

    wrap.appendChild(head);
    wrap.appendChild(list);
    return wrap;
  }

  api.parts.pages = { buildInternal: buildInternal, buildProfile: buildProfile };
})();
