/* src/plugin.js - expanded from InfinityPackageManager/InfinityPackageManager/bundle.js.
 * Regenerate with: node work/ipm-expand.mjs
 */
"use strict";
var runtime = require("./_bundle-runtime.js");
var requireModule = runtime.requireModule;
runtime.define("src/plugin.js", function (exports2, module2) {
  "use strict";
  var fs = require("fs");
  var path2 = require("path");
  var config = requireModule("src/config.js");
  var net = requireModule("src/net.js");
  var sources = requireModule("src/sources.js");
  var i18n = requireModule("src/i18n.js");
  var zstd = requireModule("src/zstd.js");
  var { log, ensureDir, rmrf, formatBytes } = requireModule("src/utils.js");
  var PLUGIN_DIR = path2.join(config.DATA_DIR, "plugins");
  var PLUGIN_REG = path2.join(config.DATA_DIR, "plugins.json");
  var FORMATS = {
    ".tar.zst": "zstd",
    ".tzst": "zstd",
    ".zstd": "zstd",
    ".zst": "zstd",
    ".tar.gz": "targz",
    ".tgz": "targz",
    ".zip": "zip",
    ".tar": "tar",
    ".gz": "gzip"
  };
  function detectFormat(fileName) {
    const lower = String(fileName || "").toLowerCase();
    const exts = Object.keys(FORMATS).sort((a, b) => b.length - a.length);
    for (const ext of exts) {
      if (lower.endsWith(ext)) return FORMATS[ext];
    }
    return null;
  }
  function loadReg() {
    try {
      return JSON.parse(fs.readFileSync(PLUGIN_REG, "utf8"));
    } catch (_) {
      return { version: 1, plugins: {} };
    }
  }
  function saveReg(d) {
    ensureDir(path2.dirname(PLUGIN_REG));
    fs.writeFileSync(PLUGIN_REG, JSON.stringify(d, null, 2) + "\n", "utf8");
  }
  function listInstalled() {
    return Object.values(loadReg().plugins || {}).sort((a, b) => a.name.localeCompare(b.name));
  }
  function getInstalled(name) {
    return (loadReg().plugins || {})[name] || null;
  }
  function setInstalled(name, info) {
    const reg = loadReg();
    reg.plugins[name] = Object.assign({}, reg.plugins[name], info, { name });
    saveReg(reg);
  }
  function removeInstalled(name) {
    const reg = loadReg();
    const existed = Boolean(reg.plugins[name]);
    delete reg.plugins[name];
    saveReg(reg);
    return existed;
  }
  function listAvailable() {
    const urls = sources.loadUrls();
    const releases = urls.releases || [];
    const map = /* @__PURE__ */ new Map();
    for (const rel of releases) {
      if (rel.kind !== "plugin") continue;
      const nt = rel.nameTxt;
      if (!nt || !nt.entries) continue;
      for (const e of nt.entries) {
        if (!map.has(e.name)) {
          map.set(e.name, { name: e.name, type: e.type, company: e.company, platform: e.platform || "", versions: [] });
        }
        const pkg = map.get(e.name);
        const asset = (rel.assets || []).find((a) => a.name === e.fileName);
        pkg.versions.push({
          version: e.version,
          tag: rel.tag,
          fileName: e.fileName,
          size: asset ? asset.size : 0,
          url: asset ? asset.url : null,
          htmlUrl: rel.htmlUrl,
          publishedAt: rel.publishedAt,
          repo: rel.repo,
          format: detectFormat(e.fileName)
        });
      }
    }
    for (const p of map.values()) {
      p.versions.sort((a, b) => {
        const va = String(a.version).split(".").map((n) => parseInt(n, 10) || 0);
        const vb = String(b.version).split(".").map((n) => parseInt(n, 10) || 0);
        const len = Math.max(va.length, vb.length);
        for (let i = 0; i < len; i++) {
          const x = va[i] || 0, y = vb[i] || 0;
          if (x !== y) return x - y;
        }
        return 0;
      });
      p.latest = p.versions[p.versions.length - 1];
    }
    return Array.from(map.values()).sort((a, b) => a.name.localeCompare(b.name));
  }
  function findAvailable(name) {
    if (!name) return null;
    const all = listAvailable();
    for (const p of all) if (p.name === name) return p;
    for (const p of all) if (p.name.toLowerCase() === name.toLowerCase()) return p;
    return null;
  }
  function extractAny(filePath, fileName, destDir) {
    const fmt = detectFormat(fileName);
    ensureDir(destDir);
    if (fmt === "zstd") return zstd.extractZstd(filePath, destDir);
    const extractor = requireModule("src/extractor.js");
    const buf = fs.readFileSync(filePath);
    if (fmt === "zip") return extractor.extractZip(buf, destDir, { strip: 0 });
    if (fmt === "targz") return extractor.extractTarGz(buf, destDir, { strip: 0 });
    if (fmt === "tar") return extractor.extractTar(buf, destDir, { strip: 0 });
    if (fmt === "gzip") {
      const zlib = require("zlib");
      const out = zlib.gunzipSync(buf);
      fs.writeFileSync(path2.join(destDir, path2.basename(fileName, ".gz")), out);
      return 1;
    }
    fs.copyFileSync(filePath, path2.join(destDir, path2.basename(fileName)));
    return 1;
  }
  async function add(names, flags) {
    flags = flags || {};
    if (!names || !names.length) {
      log.error("\u7528\u6CD5: ipm plugin add <name1,name2,...>");
      return;
    }
    ensureDir(PLUGIN_DIR);
    let okN = 0, failN = 0;
    for (const name of names) {
      try {
        const pkg = findAvailable(name);
        if (!pkg) {
          log.error("\u63D2\u4EF6\u672A\u627E\u5230: " + name);
          failN++;
          continue;
        }
        const target = pkg.latest;
        if (!target || !target.url) {
          log.error("\u63D2\u4EF6\u65E0\u4E0B\u8F7D: " + name);
          failN++;
          continue;
        }
        const fmt = target.format || detectFormat(target.fileName) || "raw";
        log.step("\u5B89\u88C5\u63D2\u4EF6 " + pkg.name + " v" + target.version + "  [" + fmt + "]");
        const tmpdir = config.get("tempdir");
        ensureDir(tmpdir);
        const tmp = path2.join(tmpdir, target.fileName);
        const tasks = requireModule("src/tasks.js");
        const dlTask = tasks.register("plugin:" + pkg.name, "download");
        try {
          await net.downloadWithRetry(target.url, tmp, {
            task: dlTask,
            progress: !flags.q,
            expectedSize: target.size
          });
        } finally {
          tasks.unregister(dlTask);
        }
        const dest = path2.join(PLUGIN_DIR, pkg.name);
        rmrf(dest);
        ensureDir(dest);
        const n = extractAny(tmp, target.fileName, dest);
        try {
          fs.unlinkSync(tmp);
        } catch (_) {
        }
        setInstalled(pkg.name, {
          name: pkg.name,
          version: target.version,
          repo: target.repo,
          fileName: target.fileName,
          format: fmt,
          path: dest,
          installedAt: (/* @__PURE__ */ new Date()).toISOString()
        });
        log.success("\u5DF2\u5B89\u88C5 " + pkg.name + " -> " + dest + "  (" + n + " \u6587\u4EF6)");
        okN++;
      } catch (e) {
        failN++;
        log.error(name + ": " + (e && e.message || String(e)));
      }
    }
    if (names.length > 1) {
      log.info("\u5B8C\u6210: " + okN + " ok" + (failN ? " / " + failN + " fail" : ""));
    }
  }
  async function del(names) {
    if (!names || !names.length) {
      log.error("\u7528\u6CD5: ipm plugin del <name1,...>");
      return;
    }
    for (const name of names) {
      const info = getInstalled(name);
      if (!info) {
        log.warn("\u672A\u5B89\u88C5: " + name);
        continue;
      }
      if (info.path && fs.existsSync(info.path)) {
        try {
          rmrf(info.path);
        } catch (_) {
        }
      }
      removeInstalled(name);
      log.success("\u5DF2\u5220\u9664\u63D2\u4EF6 " + name);
    }
  }
  async function update(names) {
    ensureDir(PLUGIN_DIR);
    const installed = listInstalled();
    if (!installed.length) {
      log.info("\u672A\u5B89\u88C5\u4EFB\u4F55\u63D2\u4EF6");
      return;
    }
    const targets = names && names.length ? installed.filter((p) => names.indexOf(p.name) !== -1) : installed;
    if (names && names.length && !targets.length) {
      log.warn("\u6CA1\u6709\u5339\u914D\u7684\u63D2\u4EF6");
      return;
    }
    try {
      const { fetchAll } = requireModule("src/update-lib.js");
      await fetchAll({});
    } catch (_) {
    }
    let okN = 0, skipN = 0;
    for (const inst of targets) {
      const pkg = findAvailable(inst.name);
      if (!pkg || !pkg.latest) {
        log.warn("  \u672A\u627E\u5230 " + inst.name);
        skipN++;
        continue;
      }
      if (pkg.latest.version === inst.version) {
        log.info("  " + inst.name + " v" + inst.version + "  \u5DF2\u662F\u6700\u65B0");
        skipN++;
        continue;
      }
      log.info("  " + inst.name + " v" + inst.version + " -> v" + pkg.latest.version);
      await add([inst.name], { q: true });
      okN++;
    }
    log.success("\u66F4\u65B0\u5B8C\u6210: " + okN + " \u66F4\u65B0" + (skipN ? " / " + skipN + " \u8DF3\u8FC7" : ""));
  }
  function search(keyword) {
    const all = listAvailable();
    const installedMap = {};
    for (const p of listInstalled()) installedMap[p.name] = p;
    const withInst = (p) => Object.assign({}, p, { installed: installedMap[p.name] || null });
    if (!keyword) return all.map(withInst);
    const lower = String(keyword).toLowerCase();
    return all.filter(
      (p) => p.name.toLowerCase().indexOf(lower) !== -1 || p.company && p.company.toLowerCase().indexOf(lower) !== -1
    ).map(withInst);
  }
  function pack(zipPath, name, version, company, outDir) {
    if (!zipPath || !fs.existsSync(zipPath)) throw new Error("ZIP \u6587\u4EF6\u4E0D\u5B58\u5728: " + zipPath);
    if (!name) throw new Error("\u63D2\u4EF6\u540D\u4E0D\u80FD\u4E3A\u7A7A");
    if (!version) throw new Error("\u7248\u672C\u4E0D\u80FD\u4E3A\u7A7A");
    const fullZip = path2.resolve(zipPath);
    const stat = fs.statSync(fullZip);
    if (!stat.isFile()) throw new Error("\u5FC5\u987B\u662F\u6587\u4EF6");
    const fd = fs.openSync(fullZip, "r");
    const head = Buffer.alloc(4);
    fs.readSync(fd, head, 0, 4, 0);
    fs.closeSync(fd);
    if (!(head[0] === 80 && head[1] === 75)) {
      throw new Error("\u4E0D\u662F\u6709\u6548\u7684 ZIP \u6587\u4EF6\uFF08\u5E94\u4EE5 PK \u5F00\u5934\uFF09");
    }
    const ver = String(version).replace(/^v/i, "");
    const outName = name + "-" + ver + ".zst";
    const target = path2.join(outDir || process.cwd(), outName);
    const zipBuf = fs.readFileSync(fullZip);
    const zstBuf = zstd.compressZstd(zipBuf, 3);
    fs.writeFileSync(target, zstBuf);
    return {
      file: target,
      name,
      version: ver,
      company: company || "null",
      sizeIn: stat.size,
      sizeOut: zstBuf.length,
      nameTxt: path2.basename(fullZip) + " v" + ver + " " + name + " plugin " + (company || "null") + "\n"
    };
  }
  function pluginPath(name) {
    if (!name) return PLUGIN_DIR;
    return path2.join(PLUGIN_DIR, name);
  }
  module2.exports = {
    PLUGIN_DIR,
    PLUGIN_REG,
    listInstalled,
    getInstalled,
    listAvailable,
    findAvailable,
    add,
    del,
    update,
    search,
    pack,
    pluginPath,
    detectFormat
  };
});
module.exports = runtime.requireModule("src/plugin.js");
