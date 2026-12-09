/* =====================================================================
 * InfinityViewer - reader part: a tab that renders a document from disk.
 *
 * Why it exists: the shell could open http pages and the products' own
 * screens, but a Markdown note or a source file dropped on the window had
 * nowhere to go. The page cannot read the file system (preload exposes one
 * postMessage function and nothing else), so the flow is always:
 *
 *   menu / Ctrl+O  ->  shell.openfile  ->  host dialog  ->  host.doc
 *   reload         ->  shell.readfile  ->  host reads    ->  host.doc
 *
 * The host never hands over a path the page then opens itself; it hands over
 * the bytes it already read, plus the reason it could not read them when it
 * could not. This part only formats what arrives: Markdown through the
 * vendored marked build, code through the vendored highlight.js bundle, and
 * a plain escaped <pre> for everything else. Both vendored scripts are
 * fetched on first use, so a session that never opens a document never pays
 * for 1.5 MB of grammar tables.
 *
 * Rendered Markdown is untrusted: a local .md may embed <img onerror> or a
 * javascript: link. sanitizeHtml() strips the element and attribute classes
 * that can execute, and every http(s) link is handed to a new tab instead of
 * being followed inside the reader.
 * ===================================================================== */
(function () {
  "use strict";

  var api = window.__InfinityShellCore;
  if (!api || !api.parts) {
    throw new Error("shell part 'reader' loaded before the core");
  }
  var t = api.t;
  var esc = api.esc;
  var send = api.send;
  var toast = api.toast;
  var state = api.state;
  var renderView = api.renderView;
  var renderTabs = api.renderTabs;
  var newTab = api.newTab;
  var showTab = api.showTab;
  var closeTab = api.closeTab;
  var Icons = api.Icons;

  /* A 40 MB log would freeze the gutter loop and the highlighter long before
   * the user could scroll it. The host caps reads at 2 MB; this is the second
   * fence, for documents that arrive from somewhere else later. */
  var MAX_LINES = 20000;
  var MAX_HIGHLIGHT = 400000;   // characters; highlight.js is superlinear

  /* ------------------------------------------------------------------ *
   * vendored scripts, loaded once per window
   * ------------------------------------------------------------------ */
  var vendor = { marked: null, hljs: null, pending: {} };

  function loadScript(src) {
    if (vendor.pending[src]) { return vendor.pending[src]; }
    var p = new Promise(function (resolve, reject) {
      var el = document.createElement("script");
      el.src = src;
      el.async = true;
      el.onload = function () { resolve(true); };
      el.onerror = function () { reject(new Error("script failed: " + src)); };
      (document.head || document.documentElement).appendChild(el);
    });
    vendor.pending[src] = p;
    return p;
  }

  function ensureMarked() {
    if (window.marked && typeof window.marked.parse === "function") {
      vendor.marked = window.marked;
      return Promise.resolve(vendor.marked);
    }
    return loadScript("assets/vendor/marked/marked.umd.js").then(function () {
      vendor.marked = window.marked;
      return vendor.marked;
    });
  }

  function ensureHljs() {
    if (window.hljs && typeof window.hljs.highlight === "function") {
      vendor.hljs = window.hljs;
      return Promise.resolve(vendor.hljs);
    }
    return loadScript("assets/vendor/highlight/hljs.readable.js").then(function () {
      vendor.hljs = window.hljs;
      return vendor.hljs;
    });
  }

  /* ------------------------------------------------------------------ *
   * file kinds
   * ------------------------------------------------------------------ */
  var LANG_BY_EXT = {
    js: "javascript", mjs: "javascript", cjs: "javascript", jsx: "javascript",
    ts: "typescript", tsx: "typescript", mts: "typescript", cts: "typescript",
    json: "json", jsonc: "json", md: "markdown", markdown: "markdown",
    html: "xml", htm: "xml", xml: "xml", svg: "xml", xaml: "xml", vue: "xml", svelte: "xml",
    css: "css", scss: "scss", sass: "scss", less: "less",
    py: "python", pyw: "python", rb: "ruby", go: "go", rs: "rust",
    java: "java", kt: "kotlin", kts: "kotlin", scala: "scala", groovy: "groovy",
    c: "c", h: "c", cc: "cpp", cpp: "cpp", cxx: "cpp", hpp: "cpp", hxx: "cpp",
    cs: "csharp", php: "php", swift: "swift", m: "objectivec", mm: "objectivec",
    sh: "bash", bash: "bash", zsh: "bash", ps1: "powershell", psm1: "powershell",
    bat: "dos", cmd: "dos", sql: "sql", yml: "yaml", yaml: "yaml",
    toml: "ini", ini: "ini", cfg: "ini", conf: "ini", properties: "properties",
    lua: "lua", pl: "perl", pm: "perl", r: "r", dart: "dart",
    ex: "elixir", exs: "elixir", erl: "erlang", hs: "haskell", clj: "clojure",
    proto: "protobuf", graphql: "graphql", gql: "graphql",
    diff: "diff", patch: "diff", dockerfile: "dockerfile", makefile: "makefile",
    cmake: "cmake", tf: "hcl", hcl: "hcl", nsi: "nsis", asm: "x86asm"
  };
  var MARKDOWN_EXT = { md: 1, markdown: 1, mdx: 1, mkd: 1 };
  var PLAIN_EXT = { txt: 1, text: 1, log: 1, csv: 1, tsv: 1, env: 1, gitignore: 1 };

  function extOf(name) {
    var s = String(name || "");
    var dot = s.lastIndexOf(".");
    if (dot < 0 || dot === s.length - 1) { return ""; }
    return s.slice(dot + 1).toLowerCase();
  }

  function isMarkdown(name) { return !!MARKDOWN_EXT[extOf(name)]; }
  function isPlain(name) { return !!PLAIN_EXT[extOf(name)]; }

  function langFor(name) {
    var ext = extOf(name);
    if (LANG_BY_EXT[ext]) { return LANG_BY_EXT[ext]; }
    var base = String(name || "").toLowerCase();
    if (base === "dockerfile") { return "dockerfile"; }
    if (base === "makefile" || base === "gnumakefile") { return "makefile"; }
    return "";
  }

  function fmtBytes(n) {
    var v = Number(n) || 0;
    if (v < 1024) { return v + " B"; }
    if (v < 1024 * 1024) { return (v / 1024).toFixed(1) + " KB"; }
    return (v / (1024 * 1024)).toFixed(2) + " MB";
  }

  function countLines(text) {
    if (!text) { return 0; }
    var n = String(text).split("\n").length;
    if (String(text).charAt(String(text).length - 1) === "\n") { n -= 1; }
    return n < 0 ? 0 : n;
  }

  /* ------------------------------------------------------------------ *
   * tabs
   * ------------------------------------------------------------------ */
  function docTabFor(file) {
    var want = String(file || "").toLowerCase();
    if (!want) { return null; }
    for (var i = 0; i < state.tabs.length; i++) {
      var tb = state.tabs[i];
      if (tb.kind === "doc" && String(tb.path || "").toLowerCase() === want) { return tb; }
    }
    return null;
  }

  /* The menu and Ctrl+O both land here. The host shows a real file dialog;
   * the answer comes back as host.doc, cancel included, so the page never has
   * to guess whether a dialog is still open. */
  function pickDoc() {
    send("shell.openfile", {});
  }

  function errText(code) {
    var c = String(code || "");
    if (c === "ENOENT") { return t("doc.errMissing"); }
    if (c === "EACCES" || c === "EPERM") { return t("doc.errDenied"); }
    if (c === "binary") { return t("doc.errBinary"); }
    if (c === "too-large") { return t("doc.errLarge"); }
    if (c === "not-a-file") { return t("doc.errNotFile"); }
    if (!c) { return t("doc.errUnknown"); }
    return c;
  }

  /* Every answer - bytes, refusal or cancellation - lands here. A refusal keeps
   * its tab: the user picked that file, so the reason, the path and a retry
   * button belong on screen instead of in a toast that vanishes in 2.6s. */
  function openDoc(p) {
    p = p || {};
    if (p.canceled) { return null; }
    if (!p.path) {
      toast(t("doc.failed") + ": " + t("doc.errUnknown"));
      return null;
    }
    var tab = docTabFor(p.path);
    if (tab) {
      tab.doc = p;
      tab.title = p.name || tab.title;
      renderView(tab);
      renderTabs({ instant: true });
      showTab(tab.id);
      return tab;
    }
    tab = newTab("about:doc", { title: p.name || p.path });
    tab.kind = "doc";
    tab.path = p.path;
    tab.doc = p;
    tab.docMode = (p.error || !isMarkdown(p.name)) ? "source" : "preview";
    tab.docWrap = false;
    tab.docSeq = 0;
    if (p.error) { toast(t("doc.failed") + ": " + errText(p.error)); }
    renderView(tab);
    renderTabs({ instant: true });
    showTab(tab.id);
    return tab;
  }

  function reloadDoc(tab) {
    if (!tab || !tab.path) { return; }
    send("shell.readfile", { path: tab.path });
  }

  /* ------------------------------------------------------------------ *
   * sanitizing rendered Markdown
   * ------------------------------------------------------------------ */
  var BAD_TAGS = { script: 1, iframe: 1, object: 1, embed: 1, link: 1, meta: 1, style: 1, base: 1, form: 1 };
  var BAD_URL = /^\s*(javascript|vbscript|data:text\/html)/i;

  function sanitizeHtml(html) {
    var box = document.createElement("div");
    box.innerHTML = String(html == null ? "" : html);
    var nodes = box.querySelectorAll("*");
    for (var i = nodes.length - 1; i >= 0; i--) {
      var el = nodes[i];
      var tag = el.tagName ? el.tagName.toLowerCase() : "";
      if (BAD_TAGS[tag]) { el.parentNode.removeChild(el); continue; }
      var attrs = Array.prototype.slice.call(el.attributes || []);
      for (var a = 0; a < attrs.length; a++) {
        var name = String(attrs[a].name || "").toLowerCase();
        var val = String(attrs[a].value || "");
        if (name.indexOf("on") === 0) { el.removeAttribute(attrs[a].name); continue; }
        if ((name === "href" || name === "src" || name === "xlink:href") && BAD_URL.test(val)) {
          el.removeAttribute(attrs[a].name);
          continue;
        }
        if (name === "src" && tag === "img" && !/^(https?:|data:image\/)/i.test(val)) {
          /* relative image paths cannot resolve from the served chrome */
          el.removeAttribute("src");
          el.setAttribute("data-doc-missing", val);
        }
      }
      if (tag === "a") { el.setAttribute("rel", "noreferrer noopener"); }
    }
    return box.innerHTML;
  }

  /* ------------------------------------------------------------------ *
   * rendering
   * ------------------------------------------------------------------ */
  function barButton(act, icon, label, extra) {
    var b = document.createElement("button");
    b.type = "button";
    b.className = "doc-btn" + (extra ? " " + extra : "");
    b.setAttribute("data-doc-act", act);
    b.title = label;
    b.innerHTML = '<span data-icon="' + esc(icon) + '"></span><span class="doc-btn-t">' + esc(label) + "</span>";
    return b;
  }

  function buildBar(tab, doc) {
    var bar = document.createElement("div");
    bar.className = "doc-bar";
    var name = document.createElement("span");
    name.className = "doc-name";
    name.textContent = doc.name || tab.title || "";
    name.title = doc.path || "";
    bar.appendChild(name);

    var meta = document.createElement("span");
    meta.className = "doc-meta";
    var bits = [fmtBytes(doc.size), t("doc.lines", { n: countLines(doc.text) })];
    var lang = langFor(doc.name || tab.title);
    if (lang) { bits.push(lang); }
    if (isMarkdown(doc.name) && lang !== "markdown") { bits.push("markdown"); }
    meta.textContent = bits.join(" · ");
    bar.appendChild(meta);

    var grow = document.createElement("span");
    grow.className = "doc-grow";
    bar.appendChild(grow);

    if (isMarkdown(doc.name)) {
      bar.appendChild(barButton("mode", tab.docMode === "preview" ? "code" : "globe",
        tab.docMode === "preview" ? t("doc.toSource") : t("doc.toPreview"), "doc-mode"));
    }
    bar.appendChild(barButton("wrap", "wrap", tab.docWrap ? t("doc.nowrap") : t("doc.wrap"),
      tab.docWrap ? "on" : ""));
    bar.appendChild(barButton("copy", "copy", t("doc.copy")));
    bar.appendChild(barButton("reload", "reload", t("doc.reload")));
    bar.appendChild(barButton("close", "close", t("doc.close")));
    return bar;
  }

  function buildGutter(lines) {
    var g = document.createElement("div");
    g.className = "doc-gutter";
    var parts = new Array(lines);
    for (var i = 0; i < lines; i++) { parts[i] = String(i + 1); }
    g.textContent = parts.join("\n");
    return g;
  }

  function paintCode(box, tab, doc) {
    var text = String(doc.text == null ? "" : doc.text);
    var lines = countLines(text);
    var body = document.createElement("div");
    body.className = "doc-body" + (tab.docWrap ? " doc-wrap" : "");
    var tooBig = lines > MAX_LINES;
    if (!tooBig) { body.appendChild(buildGutter(lines)); }
    var pre = document.createElement("pre");
    pre.className = "doc-pre";
    var code = document.createElement("code");
    code.className = "doc-code";
    code.innerHTML = esc(text);
    pre.appendChild(code);
    body.appendChild(pre);
    if (tooBig) {
      var note = document.createElement("div");
      note.className = "doc-note";
      note.textContent = t("doc.noGutter", { n: lines });
      box.appendChild(note);
    }
    box.appendChild(body);

    var lang = langFor(doc.name || tab.title);
    if (!lang || isPlain(doc.name) || text.length > MAX_HIGHLIGHT || !text) { return; }
    var seq = ++tab.docSeq;
    ensureHljs().then(function (hljs) {
      if (tab.docSeq !== seq || !code.parentNode) { return; }
      if (!hljs.getLanguage(lang)) { return; }
      try {
        code.innerHTML = hljs.highlight(text, { language: lang, ignoreIllegals: true }).value;
        code.className = "doc-code hljs";
        pre.setAttribute("data-lang", lang);
      } catch (e) { /* keep the escaped text; highlighting is decoration */ }
    }).catch(function () { /* offline build: plain text is still correct */ });
  }

  function paintMarkdown(box, tab, doc) {
    var body = document.createElement("div");
    body.className = "doc-body doc-md" + (tab.docWrap ? " doc-wrap" : "");
    body.innerHTML = '<div class="doc-md-wait">' + esc(t("doc.parsing")) + "</div>";
    box.appendChild(body);
    var seq = ++tab.docSeq;
    ensureMarked().then(function (marked) {
      if (tab.docSeq !== seq || !body.parentNode) { return; }
      var html;
      try {
        html = marked.parse(String(doc.text || ""), { gfm: true, breaks: false, mangle: false, headerIds: false });
      } catch (e) {
        body.innerHTML = '<pre class="doc-pre"><code class="doc-code">' + esc(String(doc.text || "")) + "</code></pre>";
        return;
      }
      body.innerHTML = sanitizeHtml(html);
      var links = body.querySelectorAll("a[href]");
      for (var i = 0; i < links.length; i++) { links[i].setAttribute("data-doc-link", "1"); }
    }).catch(function () {
      if (tab.docSeq !== seq) { return; }
      body.innerHTML = '<pre class="doc-pre"><code class="doc-code">' + esc(String(doc.text || "")) + "</code></pre>";
    });
  }

  function paintDoc(tab) {
    var doc = tab.doc || {};
    var box = document.createElement("div");
    box.className = "doc";

    if (doc.error) {
      var bad = document.createElement("div");
      bad.className = "doc-error";
      bad.innerHTML = '<div class="doc-error-t">' + esc(t("doc.failed")) + "</div>" +
        '<div class="doc-error-d">' + esc(errText(doc.error)) + "</div>" +
        '<div class="doc-error-p">' + esc(doc.path || "") + "</div>";
      box.appendChild(bad);
      var retry = barButton("reload", "reload", t("doc.retry"), "doc-retry");
      box.appendChild(retry);
      return box;
    }

    box.appendChild(buildBar(tab, doc));

    if (isMarkdown(doc.name) && tab.docMode === "preview") {
      paintMarkdown(box, tab, doc);
    } else {
      paintCode(box, tab, doc);
    }

    if (doc.truncated) {
      var cut = document.createElement("div");
      cut.className = "doc-note doc-cut";
      cut.textContent = t("doc.truncated", { n: fmtBytes(doc.size) });
      box.appendChild(cut);
    }
    return box;
  }

  function wireDoc(tab, box) {
    box.addEventListener("click", function (e) {
      var link = e.target.closest ? e.target.closest("[data-doc-link]") : null;
      if (link) {
        var href = link.getAttribute("href") || "";
        e.preventDefault();
        if (/^https?:/i.test(href)) { api.openUrl(href, "newTab"); }
        else if (href.charAt(0) === "#") {
          var id = href.slice(1);
          var target = id ? box.querySelector("#" + (window.CSS && CSS.escape ? CSS.escape(id) : id)) : null;
          if (target && target.scrollIntoView) { target.scrollIntoView({ block: "start" }); }
        }
        return;
      }
      var btn = e.target.closest ? e.target.closest("[data-doc-act]") : null;
      if (!btn) { return; }
      var act = btn.getAttribute("data-doc-act");
      if (act === "mode") {
        tab.docMode = tab.docMode === "preview" ? "source" : "preview";
        renderView(tab);
      } else if (act === "wrap") {
        tab.docWrap = !tab.docWrap;
        renderView(tab);
      } else if (act === "copy") {
        copyText(tab.doc && tab.doc.text);
      } else if (act === "reload") {
        reloadDoc(tab);
      } else if (act === "close") {
        closeTab(tab.id);
      }
    });
  }

  function copyText(text) {
    var s = String(text == null ? "" : text);
    var done = function () { toast(t("doc.copied")); };
    /* The renderer's clipboard is gated on focus and a secure context, so a
     * hidden or unfocused window would always fail. The host owns a real
     * clipboard; ask it last instead of claiming the copy failed. */
    var viaHost = function () { send("shell.copy", { text: s }); };
    try {
      if (navigator.clipboard && navigator.clipboard.writeText) {
        navigator.clipboard.writeText(s).then(done).catch(function () { fallbackCopy(s) ? done() : viaHost(); });
        return;
      }
    } catch (e) { /* fall through to the textarea path */ }
    fallbackCopy(s) ? done() : viaHost();
  }

  /* clipboard.writeText needs a secure context; the chrome is served over
   * loopback, which counts, but a future file:// build would not. */
  function fallbackCopy(s) {
    try {
      var ta = document.createElement("textarea");
      ta.value = s;
      ta.setAttribute("readonly", "readonly");
      ta.style.position = "fixed";
      ta.style.opacity = "0";
      document.body.appendChild(ta);
      ta.select();
      var ok = document.execCommand && document.execCommand("copy");
      document.body.removeChild(ta);
      return !!ok;
    } catch (e) { return false; }
  }

  function buildDoc(tab) {
    if (!tab.doc) {
      var wait = document.createElement("div");
      wait.className = "doc doc-wait";
      wait.textContent = t("doc.loading");
      if (!tab.docLoading) {
        tab.docLoading = true;
        reloadDoc(tab);
      }
      return wait;
    }
    var box = paintDoc(tab);
    wireDoc(tab, box);
    if (Icons && Icons.hydrate) { Icons.hydrate(box); }
    return box;
  }

  api.parts.reader = {
    buildDoc: buildDoc,
    openDoc: openDoc,
    pickDoc: pickDoc,
    requestDoc: function (file) { send("shell.readfile", { path: String(file || "") }); },
    reloadDoc: reloadDoc,
    docTabFor: docTabFor,
    langFor: langFor,
    isMarkdown: isMarkdown,
    sanitizeHtml: sanitizeHtml,
    fmtBytes: fmtBytes,
    countLines: countLines,
    extOf: extOf
  };
})();
