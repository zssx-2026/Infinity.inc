/* src/pak.js - expanded from InfinityPackageManager/InfinityPackageManager/bundle.js.
 * Regenerate with: node work/ipm-expand.mjs
 */
"use strict";
var runtime = require("./_bundle-runtime.js");
var requireModule = runtime.requireModule;
runtime.define("src/pak.js", function (exports2, module2) {
  "use strict";
  var fs = require("fs");
  var path2 = require("path");
  var config = requireModule("src/config.js");
  var PAK_FILE = path2.join(config.ROOT, "pak.json");
  var RESERVED = [
    "ipm",
    "pak",
    "help",
    "list",
    "install",
    "i",
    "add",
    "del",
    "delete",
    "update",
    "exit",
    "quit",
    "clear",
    "set",
    "lang",
    "get",
    "search",
    "download",
    "uninstall",
    "remove",
    "rm",
    "redadd",
    "redel",
    "temp",
    "run",
    "cli"
  ];
  function empty() {
    return { version: 1, updatedAt: null, packages: {} };
  }
  function load() {
    try {
      const d = JSON.parse(fs.readFileSync(PAK_FILE, "utf8"));
      if (!d.packages || typeof d.packages !== "object") d.packages = {};
      return d;
    } catch (_) {
      return empty();
    }
  }
  function save(d) {
    d.version = d.version || 1;
    d.updatedAt = (/* @__PURE__ */ new Date()).toISOString();
    try {
      fs.mkdirSync(path2.dirname(PAK_FILE), { recursive: true });
      fs.writeFileSync(PAK_FILE, JSON.stringify(d, null, 2) + "\n", "utf8");
    } catch (_) {
    }
    return d;
  }
  function list() {
    return Object.values(load().packages).sort(function(a, b) {
      return String(a.name).localeCompare(String(b.name));
    });
  }
  function get(name) {
    return load().packages[name] || null;
  }
  function has(name) {
    return Boolean(get(name));
  }
  function validateName(name) {
    if (!name || typeof name !== "string") return { ok: false, error: "nameEmpty" };
    name = name.trim();
    if (!name) return { ok: false, error: "nameEmpty" };
    if (name.length > 64) return { ok: false, error: "nameTooLong" };
    if (!/^[a-zA-Z]/.test(name)) return { ok: false, error: "nameMustStartWithLetter" };
    if (!/^[a-zA-Z][a-zA-Z0-9._-]*$/.test(name)) return { ok: false, error: "nameInvalidChars" };
    if (/[._-]$/.test(name)) return { ok: false, error: "nameInvalidChars" };
    if (name.indexOf("..") !== -1) return { ok: false, error: "nameInvalidChars" };
    if (RESERVED.indexOf(name.toLowerCase()) !== -1) return { ok: false, error: "nameReserved" };
    return { ok: true, name };
  }
  function validateUrl(url) {
    if (!url || typeof url !== "string") return { ok: false, error: "urlEmpty" };
    url = url.trim();
    if (!url) return { ok: false, error: "urlEmpty" };
    try {
      const u = new URL(url);
      if (u.protocol !== "http:" && u.protocol !== "https:") return { ok: false, error: "urlProtocol" };
      return { ok: true, url: u.toString() };
    } catch (_) {
      return { ok: false, error: "urlInvalid" };
    }
  }
  function add(name, url, flags) {
    flags = flags || {};
    const nc = validateName(name);
    if (!nc.ok) return { ok: false, error: nc.error, kind: "name" };
    name = nc.name;
    const uc = validateUrl(url);
    if (!uc.ok) return { ok: false, error: uc.error, kind: "url" };
    url = uc.url;
    const data = load();
    if (data.packages[name] && !flags.force) return { ok: false, error: "nameExists", kind: "name" };
    let fileName = "";
    try {
      fileName = path2.basename(new URL(url).pathname);
    } catch (_) {
    }
    if (!fileName) fileName = name;
    data.packages[name] = { name, url, file: fileName, addedAt: (/* @__PURE__ */ new Date()).toISOString() };
    save(data);
    return { ok: true, pkg: data.packages[name] };
  }
  function remove(name) {
    if (!name) return { ok: false, error: "notFound" };
    const data = load();
    if (!data.packages[name]) return { ok: false, error: "notFound" };
    const pkg = data.packages[name];
    delete data.packages[name];
    save(data);
    return { ok: true, pkg };
  }
  module2.exports = {
    PAK_FILE,
    empty,
    load,
    save,
    list,
    get,
    has,
    validateName,
    validateUrl,
    add,
    remove,
    RESERVED
  };
});
module.exports = runtime.requireModule("src/pak.js");
