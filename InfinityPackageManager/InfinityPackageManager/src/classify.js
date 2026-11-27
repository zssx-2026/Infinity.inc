/* src/classify.js - expanded from InfinityPackageManager/InfinityPackageManager/bundle.js.
 * Regenerate with: node work/ipm-expand.mjs
 */
"use strict";
var runtime = require("./_bundle-runtime.js");
var requireModule = runtime.requireModule;
runtime.define("src/classify.js", function (exports2, module2) {
  "use strict";
  var INSTALLER_KEYWORDS = [
    "_setup",
    "-setup",
    ".setup",
    "_installer",
    "-installer",
    ".installer",
    "_install.",
    "-install.",
    ".install.",
    "-install-",
    "_install-",
    "setup_",
    "setup-",
    "setup.",
    "install_",
    "install-",
    ".msi"
  ];
  var PORTABLE_KEYWORDS = [
    "portable",
    "_portable",
    "-portable",
    ".portable",
    "noinstall",
    "no-install",
    "no_install",
    "green",
    "_green",
    "-green",
    "green_",
    "standalone"
  ];
  var ARCHIVE_EXTS = [
    ".zip",
    ".tar.gz",
    ".tgz",
    ".tar",
    ".7z",
    ".rar",
    ".xz",
    ".bz2",
    ".gz"
  ];
  function isInstaller(name) {
    const lower = String(name || "").toLowerCase();
    for (const k of INSTALLER_KEYWORDS) {
      if (lower.indexOf(k) !== -1) return true;
    }
    return false;
  }
  function isPortable(name) {
    const lower = String(name || "").toLowerCase();
    for (const k of PORTABLE_KEYWORDS) {
      if (lower.indexOf(k) !== -1) return true;
    }
    return false;
  }
  function isArchive(name) {
    const lower = String(name || "").toLowerCase();
    for (const e of ARCHIVE_EXTS) {
      if (lower.endsWith(e)) return true;
    }
    return false;
  }
  function isExe(name) {
    return /\.(exe|app|bin|run|appimage)$/i.test(String(name || ""));
  }
  function classify(fileName) {
    if (!fileName) return "unknown";
    if (isInstaller(fileName)) return "installer";
    if (isPortable(fileName)) return "portable";
    if (isArchive(fileName)) return "archive";
    if (isExe(fileName)) return "exe";
    return "unknown";
  }
  var TYPE_LABEL = {
    installer: "\u5B89\u88C5\u7248",
    portable: "\u4FBF\u643A\u7248",
    archive: "\u538B\u7F29\u5305",
    exe: "\u53EF\u6267\u884C",
    unknown: "\u672A\u77E5"
  };
  var TYPE_LABEL_EN = {
    installer: "installer",
    portable: "portable",
    archive: "archive",
    exe: "exe",
    unknown: "unknown"
  };
  module2.exports = {
    classify,
    isInstaller,
    isPortable,
    isArchive,
    isExe,
    TYPE_LABEL,
    TYPE_LABEL_EN
  };
});
module.exports = runtime.requireModule("src/classify.js");
