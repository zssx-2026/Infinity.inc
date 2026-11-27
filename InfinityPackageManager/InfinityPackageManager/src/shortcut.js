/* src/shortcut.js - expanded from InfinityPackageManager/InfinityPackageManager/bundle.js.
 * Regenerate with: node work/ipm-expand.mjs
 */
"use strict";
var runtime = require("./_bundle-runtime.js");
var requireModule = runtime.requireModule;
runtime.define("src/shortcut.js", function (exports2, module2) {
  "use strict";
  var fs = require("fs");
  var path2 = require("path");
  var os = require("os");
  var { spawnSync, execFileSync } = require("child_process");
  function isWindows() {
    return process.platform === "win32";
  }
  function psQuote(s) {
    return "'" + String(s).replace(/'/g, "''") + "'";
  }
  function desktopDir() {
    if (!isWindows()) return null;
    try {
      const out = execFileSync("powershell.exe", [
        "-NoProfile",
        "-NonInteractive",
        "-Command",
        '[Environment]::GetFolderPath("Desktop")'
      ], { encoding: "utf8", windowsHide: true, timeout: 5e3 });
      const p = (out || "").trim();
      if (p && fs.existsSync(p)) return p;
    } catch (_) {
    }
    return path2.join(os.homedir(), "Desktop");
  }
  function startMenuDir() {
    if (!isWindows()) return null;
    const appdata = process.env.APPDATA;
    if (appdata) {
      const p = path2.join(appdata, "Microsoft", "Windows", "Start Menu", "Programs");
      if (fs.existsSync(p)) return p;
    }
    return path2.join(
      os.homedir(),
      "AppData",
      "Roaming",
      "Microsoft",
      "Windows",
      "Start Menu",
      "Programs"
    );
  }
  function startMenuAppDir() {
    const base = startMenuDir();
    if (!base) return null;
    const dir = path2.join(base, "InfinityPackageManager");
    try {
      fs.mkdirSync(dir, { recursive: true });
    } catch (_) {
    }
    return dir;
  }
  function safeName(name) {
    return String(name || "app").replace(/[<>:"/\\|?*\x00-\x1f]/g, "_").trim() || "app";
  }
  function shortcutPath(pkgName, kind) {
    const safe = safeName(pkgName);
    if (kind === "desktop") {
      const d2 = desktopDir();
      return d2 ? path2.join(d2, safe + ".lnk") : null;
    }
    const d = startMenuAppDir();
    return d ? path2.join(d, safe + ".lnk") : null;
  }
  function exists(pkgName) {
    const d = shortcutPath(pkgName, "desktop");
    const s = shortcutPath(pkgName, "startmenu");
    return {
      desktop: !!(d && fs.existsSync(d)),
      startmenu: !!(s && fs.existsSync(s))
    };
  }
  function findMainExe(dir, pkgName) {
    if (!dir || !fs.existsSync(dir)) return null;
    const candidates = [];
    function walk(d, depth) {
      if (depth > 3) return;
      let entries;
      try {
        entries = fs.readdirSync(d, { withFileTypes: true });
      } catch (_) {
        return;
      }
      for (const e of entries) {
        const full = path2.join(d, e.name);
        if (e.isDirectory()) walk(full, depth + 1);
        else if (/\.exe$/i.test(e.name)) candidates.push(full);
      }
    }
    walk(dir, 0);
    if (!candidates.length) return null;
    const lower = String(pkgName || "").toLowerCase();
    const baseName = function(p) {
      return path2.basename(p, ".exe").toLowerCase();
    };
    const exact = candidates.filter(function(c) {
      return baseName(c) === lower;
    });
    if (exact.length) return exact[0];
    const containsPkg = candidates.filter(function(c) {
      return baseName(c).indexOf(lower) !== -1;
    });
    if (containsPkg.length) return containsPkg[0];
    const pkgContains = candidates.filter(function(c) {
      return lower.indexOf(baseName(c)) !== -1;
    });
    if (pkgContains.length) return pkgContains[0];
    return candidates[0];
  }
  function createShortcut(lnkPath, targetPath, workDir, iconPath, description) {
    const parts = [
      "$ws = New-Object -ComObject WScript.Shell;",
      "$s = $ws.CreateShortcut(" + psQuote(lnkPath) + ");",
      "$s.TargetPath = " + psQuote(targetPath) + ";",
      "$s.WorkingDirectory = " + psQuote(workDir || path2.dirname(targetPath)) + ";",
      iconPath ? "$s.IconLocation = " + psQuote(iconPath + ",0") + ";" : "",
      description ? "$s.Description = " + psQuote(description) + ";" : "",
      "$s.Save();"
    ].filter(Boolean).join(" ");
    const r = spawnSync("powershell.exe", [
      "-NoProfile",
      "-NonInteractive",
      "-ExecutionPolicy",
      "Bypass",
      "-Command",
      parts
    ], { encoding: "utf8", windowsHide: true, timeout: 15e3 });
    if (r.status !== 0) {
      const err = ((r.stderr || "") + (r.stdout || "")).trim();
      throw new Error(err || "powershell exit " + r.status);
    }
    return true;
  }
  function createAll(pkgName, targetDir, exePath) {
    if (!isWindows()) return { ok: false, error: "not windows" };
    const exe = exePath || findMainExe(targetDir, pkgName);
    if (!exe) return { ok: false, error: "no exe found in " + targetDir };
    if (!fs.existsSync(exe)) return { ok: false, error: "exe not found: " + exe };
    const created = [];
    const errors = [];
    for (const kind of ["desktop", "startmenu"]) {
      const lnk = shortcutPath(pkgName, kind);
      if (!lnk) {
        errors.push(kind + ": no dir");
        continue;
      }
      try {
        createShortcut(lnk, exe, targetDir, exe, pkgName);
        created.push(kind === "desktop" ? "\u684C\u9762" : "\u5F00\u59CB\u83DC\u5355");
      } catch (e) {
        errors.push(kind + ": " + e.message);
      }
    }
    if (created.length) return { ok: true, created, exe };
    return { ok: false, error: errors.join("; ") || "unknown" };
  }
  module2.exports = {
    isWindows,
    desktopDir,
    startMenuDir,
    startMenuAppDir,
    shortcutPath,
    findMainExe,
    createShortcut,
    createAll,
    exists
  };
});
module.exports = runtime.requireModule("src/shortcut.js");
