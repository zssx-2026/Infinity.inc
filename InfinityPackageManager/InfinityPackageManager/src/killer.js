/* src/killer.js - expanded from InfinityPackageManager/InfinityPackageManager/bundle.js.
 * Regenerate with: node work/ipm-expand.mjs
 */
"use strict";
var runtime = require("./_bundle-runtime.js");
var requireModule = runtime.requireModule;
runtime.define("src/killer.js", function (exports2, module2) {
  "use strict";
  var { execFileSync } = require("child_process");
  var platform = requireModule("src/platform.js");
  var { log, color } = requireModule("src/utils.js");
  function buildCandidates(pkg) {
    const set = /* @__PURE__ */ new Set();
    const add = function(s) {
      if (!s) return;
      s = String(s).trim();
      if (!s) return;
      set.add(s);
      if (platform.isWindows()) set.add(s + ".exe");
      else set.add(s.toLowerCase());
    };
    if (pkg.name) {
      add(pkg.name);
      add(pkg.name.toLowerCase());
    }
    if (pkg.fileName) {
      let base = String(pkg.fileName).replace(/\.(exe|msi|zip|tar\.gz|tgz|tar|7z|rar)$/i, "").replace(/[_.-](x64|x86|amd64|arm64|32|64)$/i, "").replace(/[_.-](setup|installer|install|portable|port|green|noinstall|standalone)$/i, "");
      add(base);
    }
    return Array.from(set);
  }
  function killByName(name) {
    try {
      if (platform.isWindows()) {
        execFileSync("taskkill", ["/F", "/IM", name], { stdio: "ignore" });
        return true;
      } else {
        execFileSync("pkill", ["-f", name], { stdio: "ignore" });
        return true;
      }
    } catch (_) {
      return false;
    }
  }
  function killPackage(pkg) {
    if (!pkg) return 0;
    const candidates = buildCandidates(pkg);
    let count = 0;
    for (const name of candidates) {
      if (killByName(name)) count++;
    }
    return count;
  }
  function sleep(ms) {
    return new Promise(function(r) {
      setTimeout(r, ms);
    });
  }
  async function killAndWait(pkg, ms) {
    const n = killPackage(pkg);
    if (n > 0) await sleep(ms == null ? 800 : ms);
    return n;
  }
  module2.exports = {
    buildCandidates,
    killPackage,
    killAndWait,
    killByName,
    sleep
  };
});
module.exports = runtime.requireModule("src/killer.js");
