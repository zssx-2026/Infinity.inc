/* src/applist.js - expanded from InfinityPackageManager/InfinityPackageManager/bundle.js.
 * Regenerate with: node work/ipm-expand.mjs
 */
"use strict";
var runtime = require("./_bundle-runtime.js");
var requireModule = runtime.requireModule;
runtime.define("src/applist.js", function (exports2, module2) {
  "use strict";
  var fs = require("fs");
  var path2 = require("path");
  var config = requireModule("src/config.js");
  var sources = requireModule("src/sources.js");
  var APP_LIST_FILE = path2.join(config.ROOT, "applist.json");
  function build() {
    const pkgs = sources.listPackages();
    const st = sources.stats();
    return {
      version: 1,
      updatedAt: (/* @__PURE__ */ new Date()).toISOString(),
      count: pkgs.length,
      stats: {
        pkgCount: st.pkgCount,
        releaseCount: st.releaseCount,
        fileCount: st.fileCount,
        updatedAt: st.updatedAt
      },
      packages: pkgs.map(function(p) {
        return {
          name: p.name,
          type: p.type,
          company: p.company,
          latest: p.latest ? {
            version: p.latest.version,
            tag: p.latest.tag,
            fileName: p.latest.fileName,
            size: p.latest.size,
            url: p.latest.url,
            publishedAt: p.latest.publishedAt
          } : null,
          versions: (p.versions || []).map(function(v) {
            return {
              version: v.version,
              tag: v.tag,
              fileName: v.fileName,
              size: v.size,
              url: v.url,
              publishedAt: v.publishedAt
            };
          })
        };
      })
    };
  }
  function save() {
    const data = build();
    try {
      fs.writeFileSync(APP_LIST_FILE, JSON.stringify(data, null, 2) + "\n", "utf8");
    } catch (_) {
    }
    return APP_LIST_FILE;
  }
  function load() {
    try {
      return JSON.parse(fs.readFileSync(APP_LIST_FILE, "utf8"));
    } catch (_) {
      return null;
    }
  }
  module2.exports = {
    APP_LIST_FILE,
    build,
    save,
    load
  };
});
module.exports = runtime.requireModule("src/applist.js");
