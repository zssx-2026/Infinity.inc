/* src/i18n.js - expanded from InfinityPackageManager/InfinityPackageManager/bundle.js.
 * Regenerate with: node work/ipm-expand.mjs
 */
"use strict";
var runtime = require("./_bundle-runtime.js");
var requireModule = runtime.requireModule;
runtime.define("src/i18n.js", function (exports2, module2) {
  "use strict";
  var fs = require("fs");
  var path2 = require("path");
  var config = requireModule("src/config.js");
  var LANG_DIR = path2.join(config.ROOT, "lang");
  var FALLBACK = {
    cn: { unknownCommand: "\u672A\u77E5\u6216\u4E0D\u53EF\u7528\u7684\u547D\u4EE4", inputIpmHelp: "\uFF0C\u8F93\u5165ipm help\u67E5\u770B\u5E2E\u52A9" },
    "en-US": { unknownCommand: "Unknown or unavailable command", inputIpmHelp: ', run "ipm help" to see available commands' }
  };
  var DEFAULT_LANG = "en-US";
  var SYSTEM_ALIAS = {
    zh: "cn",
    "zh-cn": "cn",
    "zh-tw": "cn",
    "zh-hans": "cn",
    "zh-hant": "cn",
    "en-us": "en-US",
    "en-us-posix": "en-US",
    en_us: "en-US",
    "en-gb": "en-GB",
    en_gb: "en-GB",
    "en-gb-oed": "en-GB",
    ja: "ja",
    "ja-jp": "ja",
    jp: "ja",
    "ja_jp": "ja",
    ko: "ko",
    "ko-kr": "ko",
    kr: "ko",
    "ko_kr": "ko",
    de: "de",
    "de-de": "de",
    "de-at": "de",
    "de-ch": "de",
    fr: "fr",
    "fr-fr": "fr",
    "fr-ca": "fr",
    "fr-be": "fr"
  };
  var cache = {};
  var current = null;
  function unescapeValue(v) {
    return String(v).replace(/\\n/g, "\n").replace(/\\t/g, "	").replace(/\\r/g, "\r").replace(/\\"/g, '"').replace(/\\\\/g, "\\");
  }
  function parseLangText(text) {
    const dict = {};
    for (let raw of String(text).split(/\r?\n/)) {
      const line = raw.trim();
      if (!line) continue;
      if (line[0] === "#" || line[0] === ";") continue;
      const eq = line.indexOf("=");
      if (eq === -1) continue;
      const key = line.slice(0, eq).trim();
      let value = line.slice(eq + 1).trim();
      if (value.length >= 2 && value[0] === '"' && value[value.length - 1] === '"') {
        value = unescapeValue(value.slice(1, -1));
      }
      dict[key] = value;
    }
    return dict;
  }
  function listLangs() {
    try {
      return fs.readdirSync(LANG_DIR).filter(function(f) {
        return f.toLowerCase().endsWith(".lang");
      }).map(function(f) {
        return f.slice(0, -5);
      }).sort();
    } catch (_) {
      return [];
    }
  }
  function langFile(name) {
    return path2.join(LANG_DIR, name + ".lang");
  }
  function loadLang(name) {
    if (!name) return null;
    if (cache[name]) return cache[name];
    const f = langFile(name);
    if (!fs.existsSync(f)) return null;
    try {
      const dict = parseLangText(fs.readFileSync(f, "utf8"));
      cache[name] = dict;
      return dict;
    } catch (_) {
      return null;
    }
  }
  function detectSystemLang() {
    const loc = process.env.LC_ALL || process.env.LC_MESSAGES || process.env.LANG || typeof Intl !== "undefined" && Intl.DateTimeFormat && Intl.DateTimeFormat().resolvedOptions().locale || "";
    const lower = String(loc).toLowerCase();
    if (SYSTEM_ALIAS[lower]) return SYSTEM_ALIAS[lower];
    const parts = lower.split(/[-_]/);
    const lang2 = parts[0];
    if (lang2 === "zh") return "cn";
    if (lang2 === "en") {
      const region = parts[1] || "";
      return region === "gb" || region === "uk" ? "en-GB" : "en-US";
    }
    if (lang2 === "ja") return "ja";
    if (lang2 === "ko") return "ko";
    if (lang2 === "de") return "de";
    if (lang2 === "fr") return "fr";
    return DEFAULT_LANG;
  }
  function resolveName() {
    let explicit = "";
    try {
      explicit = config.get("lang") || "";
    } catch (_) {
    }
    if (explicit && fs.existsSync(langFile(explicit))) return explicit;
    const sys = detectSystemLang();
    if (fs.existsSync(langFile(sys))) return sys;
    const all2 = listLangs();
    if (all2.length) {
      if (all2.indexOf(DEFAULT_LANG) !== -1) return DEFAULT_LANG;
      return all2[0];
    }
    return sys;
  }
  function reload() {
    cache = {};
    current = null;
  }
  function currentName() {
    if (!current) current = resolveName();
    return current;
  }
  function t(key) {
    const dict = loadLang(currentName());
    if (dict && dict[key] != null) return dict[key];
    const sys = detectSystemLang();
    if (FALLBACK[sys] && FALLBACK[sys][key] != null) return FALLBACK[sys][key];
    if (FALLBACK[DEFAULT_LANG] && FALLBACK[DEFAULT_LANG][key] != null) return FALLBACK[DEFAULT_LANG][key];
    if (FALLBACK.cn[key] != null) return FALLBACK.cn[key];
    return key;
  }
  function all() {
    return loadLang(currentName()) || {};
  }
  function info(name) {
    const target = name || currentName();
    const dict = loadLang(target);
    if (!dict) return null;
    return {
      name: dict.name || target,
      displayName: dict.displayName || (dict.name || target),
      file: langFile(target)
    };
  }
  module2.exports = {
    t,
    all,
    info,
    current: currentName,
    listLangs,
    loadLang,
    reload,
    detectSystemLang,
    LANG_DIR,
    FALLBACK,
    DEFAULT_LANG
  };
});
module.exports = runtime.requireModule("src/i18n.js");
