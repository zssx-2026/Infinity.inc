/* src/downloader.js - expanded from InfinityPackageManager/InfinityPackageManager/bundle.js.
 * Regenerate with: node work/ipm-expand.mjs
 */
"use strict";
var runtime = require("./_bundle-runtime.js");
var requireModule = runtime.requireModule;
runtime.define("src/downloader.js", function (exports2, module2) {
  "use strict";
  var path2 = require("path");
  var sources = requireModule("src/sources.js");
  var net = requireModule("src/net.js");
  var i18n = requireModule("src/i18n.js");
  var { ensureDir, log, formatBytes } = requireModule("src/utils.js");
  async function download(name, version, flags) {
    flags = flags || {};
    if (!name) throw new Error(i18n.t("downloadUsage"));
    const pkg = sources.find(name);
    if (!pkg) throw new Error(i18n.t("pkgNotFound") + ": " + name);
    let target;
    if (version) {
      target = pkg.versions.find(function(v) {
        return v.version === version;
      });
      if (!target) throw new Error(i18n.t("versionNotFound") + ": " + name + "@" + version);
    } else {
      target = pkg.latest;
    }
    if (!target) throw new Error(name + " " + i18n.t("noFilesInPkg"));
    const outName = flags.n || target.fileName;
    const dest = path2.resolve(process.cwd(), outName);
    log.step(i18n.t("downloadStep") + " " + pkg.name + " v" + target.version);
    if (target.size) log.info(i18n.t("downloadSize") + ": " + formatBytes(target.size));
    ensureDir(path2.dirname(dest));
    await net.downloadWithRetry(target.url, dest, { expectedSize: target.size });
    log.success(i18n.t("downloadDone") + ": " + dest);
  }
  module2.exports = { download };
});
module.exports = runtime.requireModule("src/downloader.js");
