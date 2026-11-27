/* src/installer.js - expanded from InfinityPackageManager/InfinityPackageManager/bundle.js.
 * Regenerate with: node work/ipm-expand.mjs
 */
"use strict";
var runtime = require("./_bundle-runtime.js");
var requireModule = runtime.requireModule;
runtime.define("src/installer.js", function (exports2, module2) {
  "use strict";
  var fs = require("fs");
  var path2 = require("path");
  var config = requireModule("src/config.js");
  var platform = requireModule("src/platform.js");
  var registry = requireModule("src/registry.js");
  var sources = requireModule("src/sources.js");
  var net = requireModule("src/net.js");
  var extractor = requireModule("src/extractor.js");
  var runner = requireModule("src/runner.js");
  var killer = requireModule("src/killer.js");
  var tasks = requireModule("src/tasks.js");
  var versionLib = requireModule("src/version.js");
  var i18n = requireModule("src/i18n.js");
  var { ensureDir, rmrf, log, formatBytes } = requireModule("src/utils.js");
  function verifyFileHash(file, hashSpec) {
    const spec = String(hashSpec || "").trim();
    let algo = "sha256";
    let expected = spec;
    const idx = spec.indexOf(":");
    if (idx > 0) {
      algo = spec.slice(0, idx).toLowerCase();
      expected = spec.slice(idx + 1);
    }
    expected = expected.toLowerCase().replace(/[^0-9a-f]/g, "");
    if (!expected) throw new Error("hash \u503C\u65E0\u6548: " + hashSpec);
    const crypto = require("crypto");
    const h = crypto.createHash(algo);
    const fd = fs.openSync(file, "r");
    const buf = Buffer.allocUnsafe(1 << 20);
    try {
      while (true) {
        const n = fs.readSync(fd, buf, 0, buf.length, null);
        if (n <= 0) break;
        h.update(buf.slice(0, n));
      }
    } finally {
      fs.closeSync(fd);
    }
    const actual = h.digest("hex");
    if (actual !== expected) {
      throw new Error("\u54C8\u5E0C\u4E0D\u5339\u914D\n  \u7B97\u6CD5: " + algo + "\n  \u671F\u671B: " + expected + "\n  \u5B9E\u9645: " + actual);
    }
    log.success("\u54C8\u5E0C\u6821\u9A8C\u901A\u8FC7 (" + algo + ": " + actual.slice(0, 12) + "...)");
  }
  async function install(name, version, customPath, flags) {
    if (customPath && typeof customPath === "object" && flags === void 0) {
      flags = customPath;
      customPath = null;
    }
    flags = flags || {};
    if (!name) throw new Error(i18n.t("installUsage"));
    if (name.indexOf("..") !== -1 || /^[\\/]/.test(name)) {
      throw new Error("\u65E0\u6548\u7684\u5305\u540D: " + name);
    }
    const pkg = sources.find(name);
    if (!pkg) {
      const err = new Error(i18n.t("pkgNotFound") + ": " + name);
      try {
        err.suggest = sources.suggest(name, 5).map(function(s) {
          return s.name;
        });
      } catch (_) {
        err.suggest = [];
      }
      throw err;
    }
    let target;
    if (version) {
      target = pkg.versions.find(function(v) {
        return v.version === version;
      });
      if (!target) {
        throw new Error(i18n.t("versionNotFound") + ": " + name + "@" + version);
      }
    } else {
      target = sources.pickForCurrentPlatform ? sources.pickForCurrentPlatform(pkg) : pkg.latest;
      if (!target) target = pkg.latest;
      if (!target) throw new Error(name + " " + i18n.t("noFilesInPkg"));
    }
    if (!target.url) throw new Error(target.fileName + " " + i18n.t("pkgNoDownloadUrl"));
    let isInstaller;
    if (target.type === "setup") {
      isInstaller = true;
    } else if (target.type === "port") {
      isInstaller = false;
    } else {
      isInstaller = target.assetType === "installer" || runner.isInstallerType(target.fileName);
    }
    log.step(i18n.t("installingPkg") + " " + pkg.name + " v" + target.version + "  " + target.fileName);
    if (target.company && target.company !== "null") log.info("company: " + target.company);
    log.info(i18n.t("installingPlatform") + ": " + platform.platform + "/" + platform.arch);
    if (customPath && !isInstaller) log.info("\u5B89\u88C5\u8DEF\u5F84: " + path2.resolve(customPath));
    if (flags.kill !== false) {
      const n = await killer.killAndWait({ name: pkg.name, fileName: target.fileName }, 800);
      if (n > 0) log.info(i18n.t("killedProcess") + " " + pkg.name);
    }
    const tempdir = config.get("tempdir");
    ensureDir(tempdir);
    const dlDest = path2.join(tempdir, target.fileName);
    let needDownload = true;
    if (fs.existsSync(dlDest)) {
      const curSize = fs.statSync(dlDest).size;
      if (target.size && curSize === target.size) {
        log.info(i18n.t("fileExistsSkipDownload") + ": " + dlDest);
        needDownload = false;
      } else if (target.size && curSize !== target.size) {
        log.info("\u6B8B\u6587\u4EF6 " + formatBytes(curSize) + " \u2260 " + formatBytes(target.size) + "\uFF0C\u5220\u9664\u91CD\u4E0B");
        try {
          fs.unlinkSync(dlDest);
        } catch (_) {
        }
      }
    }
    if (needDownload) {
      log.info(i18n.t("installingDownload") + " " + target.url);
      const dlTask = tasks.register(pkg.name, "download");
      try {
        await net.downloadWithRetry(target.url, dlDest, {
          task: dlTask,
          progress: !flags.q,
          expectedSize: target.size
        });
      } finally {
        tasks.unregister(dlTask);
      }
    }
    if (flags.hash) {
      const expected = target.digest;
      if (!expected) {
        log.warn("GitHub \u672A\u8BB0\u5F55\u6B64 asset \u7684\u54C8\u5E0C\uFF0C\u8DF3\u8FC7\u6821\u9A8C");
      } else {
        try {
          verifyFileHash(dlDest, expected);
        } catch (e) {
          try {
            fs.unlinkSync(dlDest);
          } catch (_) {
          }
          throw e;
        }
      }
    }
    if (isInstaller) {
      if (flags["no-run"]) {
        log.success(i18n.t("downloadDone") + ": " + dlDest);
      } else {
        log.info(i18n.t("runningInstaller") + " " + target.fileName);
        const instTask = tasks.register(pkg.name, "install");
        try {
          const code = await runner.runInstaller(dlDest, target.fileName, flags);
          if (code === 0 || code === 3010) log.success(i18n.t("installerDone"));
          else log.warn(i18n.t("installerExitCode") + ": " + code);
        } catch (err) {
          log.error(i18n.t("installerFailed") + ": " + err.message);
        } finally {
          tasks.unregister(instTask);
        }
        if (!flags.k) {
          try {
            fs.unlinkSync(dlDest);
          } catch (_) {
          }
          log.info(i18n.t("installerRemoved"));
        }
      }
      registry.add(pkg.name, {
        name: pkg.name,
        version: target.version,
        company: target.company,
        type: target.type,
        fileName: target.fileName,
        source: target.htmlUrl || null,
        path: flags.k ? dlDest : "",
        installedAt: (/* @__PURE__ */ new Date()).toISOString()
      });
      versionLib.setCurrent(pkg.name, target.version);
      return;
    }
    let finalDir;
    if (customPath) {
      const resolved = path2.resolve(customPath);
      const base = path2.basename(resolved).toLowerCase();
      finalDir = base === pkg.name.toLowerCase() ? resolved : path2.join(resolved, pkg.name);
    } else {
      finalDir = path2.join(config.get("installdir"), pkg.name);
    }
    rmrf(finalDir);
    ensureDir(finalDir);
    log.info(i18n.t("installingExtract") + " " + finalDir);
    if (runner.isArchiveType(target.fileName)) {
      try {
        const buf = fs.readFileSync(dlDest);
        const lower = target.fileName.toLowerCase();
        if (lower.endsWith(".zip")) extractor.extractZip(buf, finalDir, { strip: 0 });
        else if (lower.endsWith(".tar.gz") || lower.endsWith(".tgz")) extractor.extractTarGz(buf, finalDir, { strip: 1 });
        else if (lower.endsWith(".tar")) extractor.extractTar(buf, finalDir, { strip: 1 });
      } catch (err) {
        log.error("\u89E3\u538B\u5931\u8D25: " + err.message);
      }
    } else {
      const dst = path2.join(finalDir, target.fileName);
      fs.copyFileSync(dlDest, dst);
      try {
        platform.chmodExec(dst);
      } catch (_) {
      }
    }
    try {
      fs.unlinkSync(dlDest);
    } catch (_) {
    }
    registry.add(pkg.name, {
      name: pkg.name,
      version: target.version,
      company: target.company,
      type: target.type,
      fileName: target.fileName,
      source: target.htmlUrl || null,
      path: finalDir,
      installedAt: (/* @__PURE__ */ new Date()).toISOString()
    });
    versionLib.setCurrent(pkg.name, target.version);
    log.success(i18n.t("installingDone") + " " + pkg.name + " -> " + finalDir);
    await offerShortcuts(pkg.name, finalDir, flags);
  }
  async function offerShortcuts(pkgName, targetDir, flags) {
    if (flags && (flags.q || flags["no-shortcut"])) return;
    if (process.platform !== "win32") return;
    const shortcut = requireModule("src/shortcut.js");
    const exe = shortcut.findMainExe(targetDir, pkgName);
    if (!exe) return;
    const created = [];
    const askDesktop = i18n.t("createDesktopShortcut") !== "createDesktopShortcut" ? i18n.t("createDesktopShortcut") : "\u521B\u5EFA\u684C\u9762\u5FEB\u6377\u65B9\u5F0F\uFF1F";
    const wantDesktop = await runner.askYesNo(askDesktop, true);
    if (wantDesktop) {
      try {
        const lnk = shortcut.shortcutPath(pkgName, "desktop");
        if (lnk) {
          shortcut.createShortcut(lnk, exe, targetDir, exe, pkgName);
          created.push("\u684C\u9762");
        }
      } catch (e) {
        log.warn("\u684C\u9762\u5FEB\u6377\u65B9\u5F0F\u521B\u5EFA\u5931\u8D25: " + e.message);
      }
    }
    const askStart = i18n.t("createStartMenuShortcut") !== "createStartMenuShortcut" ? i18n.t("createStartMenuShortcut") : "\u521B\u5EFA\u5F00\u59CB\u83DC\u5355\u5FEB\u6377\u65B9\u5F0F\uFF1F";
    const wantStart = await runner.askYesNo(askStart, true);
    if (wantStart) {
      try {
        const lnk = shortcut.shortcutPath(pkgName, "startmenu");
        if (lnk) {
          shortcut.createShortcut(lnk, exe, targetDir, exe, pkgName);
          created.push("\u5F00\u59CB\u83DC\u5355");
        }
      } catch (e) {
        log.warn("\u5F00\u59CB\u83DC\u5355\u5FEB\u6377\u65B9\u5F0F\u521B\u5EFA\u5931\u8D25: " + e.message);
      }
    }
    if (created.length) {
      log.success("\u5FEB\u6377\u65B9\u5F0F\u5DF2\u521B\u5EFA: " + created.join(" + "));
    }
  }
  async function uninstall(name) {
    if (!name) throw new Error(i18n.t("uninstallUsage"));
    const info = registry.get(name);
    if (!info) throw new Error(i18n.t("notInstalled") + ": " + name);
    await killer.killAndWait({ name, fileName: info.fileName }, 500);
    if (info.path && fs.existsSync(info.path)) {
      try {
        const stat = fs.statSync(info.path);
        if (stat.isDirectory()) rmrf(info.path);
        else fs.unlinkSync(info.path);
        log.info(i18n.t("deletedPath") + " " + info.path);
      } catch (_) {
      }
    }
    registry.remove(name);
    versionLib.removeCurrent(name);
    log.success(i18n.t("uninstalled") + " " + name);
  }
  async function updatePackage(name, flags) {
    flags = Object.assign({ q: true }, flags || {});
    flags.q = true;
    const installed = registry.list();
    if (!installed.length) {
      log.info(i18n.t("noInstalledPkgs"));
      return 0;
    }
    const targets = name ? installed.filter(function(p) {
      return p.name === name;
    }) : installed;
    if (name && !targets.length) throw new Error(i18n.t("notInstalled") + ": " + name);
    let count = 0;
    for (const inst of targets) {
      const pkg = sources.find(inst.name);
      if (!pkg || !pkg.latest) {
        log.warn(i18n.t("pkgNotFound") + ": " + inst.name);
        continue;
      }
      if (versionLib.compareVer(pkg.latest.version, inst.version) <= 0) {
        log.info("  " + inst.name + " v" + inst.version + "  " + i18n.t("updateAlreadyLatest"));
        continue;
      }
      log.info("  " + inst.name + " v" + inst.version + " -> v" + pkg.latest.version);
      const customPath = inst.path || null;
      const n = await killer.killAndWait({ name: inst.name, fileName: pkg.latest.fileName }, 800);
      if (n > 0) log.info("  " + i18n.t("killedProcess") + " " + inst.name);
      await install(pkg.name, pkg.latest.version, customPath, {
        q: true,
        k: false,
        "no-run": false,
        kill: false
      });
      count++;
    }
    return count;
  }
  async function addPackage(name, url, flags) {
    flags = flags || {};
    if (!name) throw new Error(i18n.t("addUsage"));
    if (!url) {
      log.warn(i18n.t("addNeedUrl"));
      return;
    }
    const tempdir = config.get("tempdir");
    ensureDir(tempdir);
    const urlPath = new URL(url).pathname;
    const fileName = path2.basename(urlPath) || name;
    const dest = path2.join(tempdir, fileName);
    log.step(i18n.t("addingPkg") + " " + name + " <- " + url);
    const dlTask = tasks.register(name, "download");
    try {
      await net.downloadWithRetry(url, dest, { task: dlTask, progress: !flags.q });
    } finally {
      tasks.unregister(dlTask);
    }
    const isInstaller = runner.isInstallerType(fileName);
    if (isInstaller && !flags["no-run"]) {
      const instTask = tasks.register(name, "install");
      try {
        const code = await runner.runInstaller(dest, fileName, flags);
        if (code === 0 || code === 3010) log.success(i18n.t("installerDone"));
        else log.warn(i18n.t("installerExitCode") + ": " + code);
      } catch (err) {
        log.error(i18n.t("installerFailed") + ": " + err.message);
      } finally {
        tasks.unregister(instTask);
      }
      if (!flags.k) {
        try {
          fs.unlinkSync(dest);
        } catch (_) {
        }
      }
    }
    registry.add(name, {
      name,
      version: null,
      source: url,
      path: dest,
      type: isInstaller ? "installer" : "added",
      installedAt: (/* @__PURE__ */ new Date()).toISOString()
    });
    log.success(i18n.t("addingDone") + " " + name);
  }
  async function registerDisk(name, diskPath) {
    if (!name || !diskPath) throw new Error(i18n.t("redaddUsage"));
    const fullPath = path2.resolve(diskPath);
    if (!fs.existsSync(fullPath)) throw new Error(i18n.t("pathNotExist") + ": " + fullPath);
    registry.add(name, {
      name,
      version: null,
      source: "disk",
      path: fullPath,
      type: "registered",
      registeredAt: (/* @__PURE__ */ new Date()).toISOString()
    });
    log.success(i18n.t("registered") + " " + name + " -> " + fullPath);
  }
  async function unregister(name) {
    if (!name) throw new Error(i18n.t("redelUsage"));
    const info = registry.get(name);
    if (!info) throw new Error(i18n.t("notRegistered") + ": " + name);
    registry.remove(name);
    log.success(i18n.t("unregistered") + " " + name + " (" + i18n.t("diskKeep") + " " + info.path + ")");
  }
  module2.exports = {
    install,
    uninstall,
    updatePackage,
    addPackage,
    registerDisk,
    unregister
  };
});
module.exports = runtime.requireModule("src/installer.js");
