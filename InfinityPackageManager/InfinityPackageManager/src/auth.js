/* src/auth.js - expanded from InfinityPackageManager/InfinityPackageManager/bundle.js.
 * Regenerate with: node work/ipm-expand.mjs
 */
"use strict";
var runtime = require("./_bundle-runtime.js");
var requireModule = runtime.requireModule;
runtime.define("src/auth.js", function (exports2, module2) {
  "use strict";
  var fs = require("fs");
  var path2 = require("path");
  var os = require("os");
  var AUTH_FILE = path2.join(os.homedir(), ".ipm", "auth.json");
  function load() {
    try {
      return JSON.parse(fs.readFileSync(AUTH_FILE, "utf8"));
    } catch (_) {
      return null;
    }
  }
  function save(d) {
    fs.mkdirSync(path2.dirname(AUTH_FILE), { recursive: true });
    fs.writeFileSync(AUTH_FILE, JSON.stringify(d, null, 2) + "\n", "utf8");
    try {
      fs.chmodSync(AUTH_FILE, 384);
    } catch (_) {
    }
  }
  function logout() {
    try {
      fs.unlinkSync(AUTH_FILE);
      return true;
    } catch (_) {
      return false;
    }
  }
  function getToken() {
    const a = load();
    return a && a.token || process.env['gittoken_zssx-2026_1'] || process.env.GITHUB_TOKEN || process.env.GH_TOKEN || null;
  }
  module2.exports = { load, save, logout, getToken, AUTH_FILE };
});
module.exports = runtime.requireModule("src/auth.js");
