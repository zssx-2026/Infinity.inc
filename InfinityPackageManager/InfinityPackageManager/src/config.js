/* src/config.js - expanded from InfinityPackageManager/InfinityPackageManager/bundle.js.
 * Regenerate with: node work/ipm-expand.mjs
 */
"use strict";
var runtime = require("./_bundle-runtime.js");
var requireModule = runtime.requireModule;
runtime.define("src/config.js", function (exports2, module2) {
  "use strict";
  var fs = require("fs");
  var path2 = require("path");
  var os = require("os");
  var platform = requireModule("src/platform.js");
  function detectRoot() {
    if (process.env.IPM_ROOT) {
      try {
        return path2.resolve(process.env.IPM_ROOT);
      } catch (_) {
      }
    }
    /*
     * Layout mode: app.cjs runs under a shared node.exe, so process.execPath
     * is always ...\node.exe and says nothing about which face launched us.
     * The launcher exports the real name through INFINITY_EXE_NAME; folding
     * it into the path keeps the isNodeExe test below honest, and every
     * normal launch (where the name is absent) behaves exactly as before.
     */
    const exec = process.env.INFINITY_EXE_NAME
      ? path2.resolve(path2.dirname(process.execPath || "."), process.env.INFINITY_EXE_NAME)
      : process.execPath || "";
    const isNodeExe = /(^|[\\/])node(\.exe)?$/i.test(exec);
    if (isNodeExe) return path2.resolve(__dirname, "..");
    return path2.dirname(exec);
  }
  var ROOT = detectRoot();
  var DATA_DIR = process.env.IPM_HOME ? path2.resolve(process.env.IPM_HOME) : path2.join(os.homedir(), ".ipm");
  try {
    fs.mkdirSync(DATA_DIR, { recursive: true });
  } catch (_) {
  }
  var SETTINGS_FILE = path2.join(ROOT, "settings.json");
  var DEFAULTS = {
    tempdir: "",
    installdir: "",
    registryfile: "",
    lang: "",
    hotkey: "ctrl+x",
    "network.retries": 4,
    "network.retryDelayMs": 800,
    "network.timeoutMs": 3e4,
    "github.token": "",
    "github.apiBase": "https://api.github.com"
  };
  function loadRaw() {
    try {
      return JSON.parse(fs.readFileSync(SETTINGS_FILE, "utf8"));
    } catch (_) {
      return {};
    }
  }
  function saveRaw(d) {
    try {
      fs.mkdirSync(path2.dirname(SETTINGS_FILE), { recursive: true });
      fs.writeFileSync(SETTINGS_FILE, JSON.stringify(d, null, 2) + "\n", "utf8");
    } catch (_) {
    }
  }
  function resolvePath(p) {
    if (!p) return p;
    if (p === "~" || p.indexOf("~/") === 0 || p.indexOf("~\\") === 0) {
      return path2.join(os.homedir(), p.slice(1).replace(/^[\\/]/, ""));
    }
    return path2.isAbsolute(p) ? p : path2.resolve(ROOT, p);
  }
  function get(key) {
    const raw = loadRaw();
    if (key === "tempdir") return raw.tempdir ? resolvePath(raw.tempdir) : path2.join(DATA_DIR, "temp");
    if (key === "installdir") return raw.installdir ? resolvePath(raw.installdir) : platform.defaultInstallDir();
    if (key === "registryfile") return raw.registryfile ? resolvePath(raw.registryfile) : path2.join(DATA_DIR, "registry.json");
    if (key === "versionfile") return path2.join(DATA_DIR, "versions.json");
    if (key === "lang") return raw.lang || "";
    if (key === "hotkey") return raw.hotkey || DEFAULTS.hotkey;
    if (key === "github.token") return raw.github && raw.github.token || "";
    if (key === "github.apiBase") return raw.github && raw.github.apiBase || DEFAULTS["github.apiBase"];
    if (key.indexOf("network.") === 0) {
      const sub = key.slice(8);
      return raw.network && raw.network[sub] != null ? raw.network[sub] : DEFAULTS[key];
    }
    return raw[key];
  }
  function set(key, value) {
    const raw = loadRaw();
    if (key === "tempdir" || key === "installdir" || key === "registryfile" || key === "lang" || key === "hotkey") {
      raw[key] = value;
    } else if (key.indexOf("github.") === 0) {
      if (!raw.github) raw.github = {};
      raw.github[key.slice(7)] = value;
    } else if (key.indexOf("network.") === 0) {
      if (!raw.network) raw.network = {};
      let v = value;
      if (key === "network.retries" || key === "network.retryDelayMs" || key === "network.timeoutMs") v = Number(value);
      raw.network[key.slice(8)] = v;
    } else {
      raw[key] = value;
    }
    saveRaw(raw);
  }
  function list() {
    const raw = loadRaw();
    let i18n = null;
    try {
      i18n = requireModule("src/i18n.js");
    } catch (_) {
    }
    let langDisplay;
    if (raw.lang) langDisplay = raw.lang;
    else if (i18n) langDisplay = i18n.current() + " (" + i18n.t("langFollowSystem") + ")";
    else langDisplay = "";
    return {
      tempdir: get("tempdir"),
      installdir: get("installdir"),
      registryfile: get("registryfile"),
      lang: langDisplay,
      hotkey: get("hotkey"),
      "network.retries": get("network.retries"),
      "network.retryDelayMs": get("network.retryDelayMs"),
      "network.timeoutMs": get("network.timeoutMs"),
      "github.token": raw.github && raw.github.token || "",
      "github.apiBase": raw.github && raw.github.apiBase || DEFAULTS["github.apiBase"]
    };
  }
  module2.exports = { get, set, list, ROOT, DATA_DIR, SETTINGS_FILE };
});
module.exports = runtime.requireModule("src/config.js");
