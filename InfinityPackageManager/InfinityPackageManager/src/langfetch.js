/* src/langfetch.js - expanded from InfinityPackageManager/InfinityPackageManager/bundle.js.
 * Regenerate with: node work/ipm-expand.mjs
 */
"use strict";
var runtime = require("./_bundle-runtime.js");
var requireModule = runtime.requireModule;
runtime.define("src/langfetch.js", function (exports2, module2) {
  "use strict";
  var fs = require("fs");
  var path2 = require("path");
  var net = requireModule("src/net.js");
  var sources = requireModule("src/sources.js");
  var i18n = requireModule("src/i18n.js");
  var { ensureDir, log } = requireModule("src/utils.js");
  var KEYWORD = "ipm lang";
  function isLangRelease(rel) {
    const text = String((rel && rel.name || "") + " " + (rel && rel.version || "")).toLowerCase();
    return text.indexOf(KEYWORD) !== -1;
  }
  function findLangAssets(rel) {
    return (rel.files || []).filter(function(f) {
      return f.name && f.name.toLowerCase().endsWith(".lang");
    });
  }
  async function fetchLangs(flags) {
    flags = flags || {};
    const pkgs = sources.listAvailable();
    const hits = pkgs.filter(isLangRelease);
    if (!hits.length) {
      log.warn(i18n.t("langGetNone"));
      return 0;
    }
    ensureDir(i18n.LANG_DIR);
    let count = 0;
    const seen = /* @__PURE__ */ new Set();
    for (const rel of hits) {
      for (const f of findLangAssets(rel)) {
        const fileName = path2.basename(f.name);
        if (seen.has(fileName)) continue;
        seen.add(fileName);
        const dest = path2.join(i18n.LANG_DIR, fileName);
        if (!flags.q) log.info("  " + f.name + "  (" + rel.version + ")");
        try {
          await net.downloadWithRetry(f.url, dest);
          count++;
        } catch (err) {
          log.error(f.name + ": " + err.message);
        }
      }
    }
    i18n.reload();
    if (count > 0) log.success(i18n.t("langGetOK") + " (" + count + ")");
    else log.warn(i18n.t("langGetNone"));
    return count;
  }
  module2.exports = { fetchLangs, KEYWORD };
});
module.exports = runtime.requireModule("src/langfetch.js");
