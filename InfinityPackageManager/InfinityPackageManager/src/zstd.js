/* src/zstd.js - expanded from InfinityPackageManager/InfinityPackageManager/bundle.js.
 * Regenerate with: node work/ipm-expand.mjs
 */
"use strict";
var runtime = require("./_bundle-runtime.js");
var requireModule = runtime.requireModule;
runtime.define("src/zstd.js", function (exports2, module2) {
  "use strict";
  var fs = require("fs");
  var path2 = require("path");
  var zlib = require("zlib");
  var _fzstd = null;
  var _fzstdTried = false;
  function getFzstd() {
    if (_fzstdTried) return _fzstd;
    _fzstdTried = true;
    try {
      _fzstd = requireModule("src/vendor/fzstd/index.js");
    } catch (_) {
      _fzstd = null;
    }
    return _fzstd;
  }
  function decompressZstd(buf) {
    const input = Buffer.isBuffer(buf) ? buf : Buffer.from(buf);
    if (typeof zlib.zstdDecompressSync === "function") {
      try {
        return zlib.zstdDecompressSync(input);
      } catch (_) {
      }
    }
    const fz = getFzstd();
    if (fz && typeof fz.decompress === "function") {
      const out = fz.decompress(new Uint8Array(input));
      return Buffer.from(out);
    }
    throw new Error("zstd \u89E3\u7801\u4E0D\u53EF\u7528\uFF08Node \u7248\u672C\u8FC7\u4F4E\u4E14 fzstd \u672A\u5B89\u88C5\uFF09");
  }
  function compressZstd(buf, level) {
    const input = Buffer.isBuffer(buf) ? buf : Buffer.from(buf);
    if (typeof zlib.zstdCompressSync !== "function") {
      throw new Error("\u9700\u8981 Node 22.15+ \u624D\u652F\u6301 zstd \u538B\u7F29\uFF08\u5F53\u524D " + process.version + "\uFF09");
    }
    return zlib.zstdCompressSync(input, { level: level || 3 });
  }
  function extractZstd(zstFile, destDir) {
    const { ensureDir } = requireModule("src/utils.js");
    ensureDir(destDir);
    const data = fs.readFileSync(zstFile);
    const out = decompressZstd(data);
    try {
      const extractor = requireModule("src/extractor.js");
      const n = extractor.extractTar(out, destDir, { strip: 0 });
      if (n > 0) return n;
    } catch (_) {
    }
    if (out.length >= 4 && out[0] === 80 && out[1] === 75) {
      try {
        const extractor = requireModule("src/extractor.js");
        const n = extractor.extractZip(out, destDir, { strip: 0 });
        if (n > 0) return n;
      } catch (_) {
      }
    }
    let outName = "content.bin";
    const base = path2.basename(zstFile).replace(/\.(zst|zstd|tzst)$/i, "").replace(/\.(zip|tar|gz)$/i, "");
    if (base) outName = base;
    fs.writeFileSync(path2.join(destDir, outName), out);
    return 1;
  }
  module2.exports = { decompressZstd, compressZstd, extractZstd, getFzstd };
});
module.exports = runtime.requireModule("src/zstd.js");
