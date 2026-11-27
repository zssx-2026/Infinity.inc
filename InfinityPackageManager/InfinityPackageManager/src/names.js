/* src/names.js - expanded from InfinityPackageManager/InfinityPackageManager/bundle.js.
 * Regenerate with: node work/ipm-expand.mjs
 */
"use strict";
var runtime = require("./_bundle-runtime.js");
var requireModule = runtime.requireModule;
runtime.define("src/names.js", function (exports2, module2) {
  "use strict";
  function parse(text) {
    const out = [];
    const lines = String(text || "").split(/\r?\n/);
    for (const raw of lines) {
      const line = raw.trim();
      if (!line || line[0] === "#") continue;
      const parts = line.split(/\s+/);
      if (parts.length < 4) continue;
      const fileName = parts[0];
      let version = parts[1] || "";
      if (/^v/i.test(version)) version = version.slice(1);
      const name = parts[2];
      const type = (parts[3] || "").toLowerCase();
      const company = parts[4] || "null";
      /*
       * The sixth column names the operating system the file targets.
       * Files published before this column existed simply stop at the
       * company, so an absent value is kept as an empty string - meaning
       * any platform - rather than guessed at from the file name.
       */
      const platform = (parts[5] || "").toLowerCase();
      if (type !== "setup" && type !== "port") continue;
      out.push({ fileName, version, name, type, company, platform });
    }
    return out;
  }
  module2.exports = { parse };
});
module.exports = runtime.requireModule("src/names.js");
