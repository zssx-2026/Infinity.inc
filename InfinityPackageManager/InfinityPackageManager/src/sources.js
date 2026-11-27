/* src/sources.js - expanded from InfinityPackageManager/InfinityPackageManager/bundle.js.
 * Regenerate with: node work/ipm-expand.mjs
 */
"use strict";
var runtime = require("./_bundle-runtime.js");
var requireModule = runtime.requireModule;
runtime.define("src/sources.js", function (exports2, module2) {
  "use strict";
  var path2 = require("path");
  var config = requireModule("src/config.js");
  var versionLib = requireModule("src/version.js");
  var { readJson } = requireModule("src/utils.js");
  var pinyin = requireModule("src/pinyin.js");
  var URL_FILE = path2.join(config.ROOT, "url.json");
  function loadUrls() {
    return readJson(URL_FILE, {}) || {};
  }
  function tokenize(s) {
    return String(s || "").toLowerCase().replace(/[_\-\.\/\\]/g, " ").split(/\s+/).filter(Boolean);
  }
  function listPackages() {
    const urls = loadUrls();
    const releases = urls.releases || [];
    const map = /* @__PURE__ */ new Map();
    for (const rel of releases) {
      const nt = rel.nameTxt;
      if (!nt || !nt.entries) continue;
      for (const e of nt.entries) {
        if (!map.has(e.name)) {
          map.set(e.name, { name: e.name, type: e.type, company: e.company, platform: e.platform || "", versions: [] });
        }
        const pkg = map.get(e.name);
        const asset = (rel.assets || []).find(function(a) {
          return a.name === e.fileName;
        });
        pkg.versions.push({
          version: e.version,
          tag: rel.tag,
          fileName: e.fileName,
          type: e.type,
          company: e.company,
          platform: e.platform || "",
          url: asset ? asset.url : null,
          size: asset ? asset.size : 0,
          assetType: asset ? asset.type : "unknown",
          digest: asset ? asset.digest || null : null,
          publishedAt: rel.publishedAt,
          htmlUrl: rel.htmlUrl,
          repo: rel.repo || null
        });
      }
    }
    for (const pkg of map.values()) {
      pkg.versions.sort(function(a, b) {
        return versionLib.compareVer(a.version, b.version);
      });
      pkg.latest = pkg.versions[pkg.versions.length - 1];
    }
    return Array.from(map.values()).sort(function(a, b) {
      return a.name.toLowerCase().localeCompare(b.name.toLowerCase());
    });
  }
  function find(name) {
    if (!name) return null;
    for (const p of listPackages()) if (p.name === name) return p;
    for (const p of listPackages()) if (p.name.toLowerCase() === String(name).toLowerCase()) return p;
    return null;
  }
  function findFuzzy(name) {
    const all = listPackages();
    const lower = String(name || "").toLowerCase();
    for (const p of all) if (p.name.toLowerCase() === lower) return p;
    for (const p of all) if (p.name.toLowerCase().indexOf(lower) === 0) return p;
    for (const p of all) if (p.name.toLowerCase().indexOf(lower) !== -1) return p;
    return null;
  }
  function findByFile(name) {
    if (!name) return null;
    const lower = String(name).toLowerCase();
    const all = listPackages();
    for (const p of all) for (const f of p.versions) if (f.fileName.toLowerCase() === lower) return { pkg: p, file: f };
    for (const p of all) for (const f of p.versions) if (f.fileName.toLowerCase().indexOf(lower) !== -1) return { pkg: p, file: f };
    return null;
  }
  /*
   * The platform tokens for this machine, most specific first.
   *
   * Order is the whole point: win-arm64 also contains win, so a plain
   * substring test would let an ARM build answer on an Intel machine.
   * The list runs from the exact tag down to the family name, and the
   * earliest index wins, so the most specific match takes the slot.
   */
  function selfPlatformTokens() {
    const arch = process.arch;
    if (process.platform === "win32") {
      if (arch === "arm64") return ["win-arm64", "winarm64", "windows-arm64", "windows", "win32", "win"];
      if (arch === "ia32") return ["winx86", "win-x86", "win-ia32", "win32-x86", "windows", "win32", "win"];
      return ["win64", "win-x64", "win-amd64", "win32-x64", "windows", "win32", "win"];
    }
    if (process.platform === "darwin") {
      if (arch === "arm64") return ["mac-arm64", "macos-arm64", "darwin-arm64", "osx-arm64", "macos", "mac", "darwin", "osx"];
      return ["mac-x64", "macos-x64", "darwin-x64", "osx-x64", "mac-intel", "macos", "mac", "darwin", "osx"];
    }
    if (arch === "arm64") return ["linux-arm64", "linux-aarch64", "arm64", "linux", "gnu"];
    return ["linux-x64", "linux-amd64", "linux-x86_64", "linux", "gnu"];
  }

  /*
   * Choose the build for this machine.
   *
   * A name.txt entry may name the platform it targets in its sixth
   * column. When one does, that column decides and the file name is not
   * consulted - a publisher who wrote win64 there means win64, whatever
   * the file happens to be called.
   *
   * Entries published before the column existed carry an empty value,
   * and those fall back to matching the file name, which is what this
   * always did. An old catalogue keeps working; a new one gets sharper.
   */
  function pickForCurrentPlatform(pkg) {
    if (!pkg || !pkg.versions || !pkg.versions.length) return null;

    const tokens = selfPlatformTokens();
    const arch = process.arch;
    const isArm = arch === "arm64" || arch === "arm";

    /* A build naming an architecture this machine is not cannot be
     * right, however well its other words match. */
    function wrongArch(p) {
      if (!isArm && p.indexOf("arm") !== -1) return true;
      if (isArm && (p.indexOf("x64") !== -1 || p.indexOf("amd64") !== -1 ||
          p.indexOf("x86_64") !== -1 || p.indexOf("ia32") !== -1)) return true;
      return false;
    }

    let best = null;
    let bestRank = -1;
    for (const v of pkg.versions) {
      const p = String(v.platform || "").toLowerCase();
      if (!p || wrongArch(p)) continue;
      for (let i = 0; i < tokens.length; i++) {
        if (p.indexOf(tokens[i]) === -1) continue;
        if (bestRank === -1 || i < bestRank) { best = v; bestRank = i; }
        break;
      }
    }
    if (best) return best;

    try {
      const platform = requireModule("src/platform.js");
      return platform.pickAsset(pkg.versions, pkg.name);
    } catch (_) {
      return pkg.latest;
    }
  }
  function stats() {
    const urls = loadUrls();
    const releases = urls.releases || [];
    const pkgs = listPackages();
    let fileCount = 0;
    for (const r of releases) fileCount += (r.assets || []).length;
    return {
      releaseCount: releases.length,
      pkgCount: pkgs.length,
      fileCount,
      updatedAt: urls.updatedAt || null
    };
  }
  function search(opts) {
    opts = opts || {};
    const text = String(opts.text || "").trim();
    const type = opts.type || null;
    const company = opts.company || null;
    const exclC = opts.excludeCompanies || [];
    const version = opts.version || null;
    const exclV = opts.excludeVersions || [];
    const fullWord = opts.fullWord;
    const allVersions = opts.allVersions;
    const tokens = tokenize(text);
    const lowerText = text.toLowerCase();
    const results = [];
    for (const pkg of listPackages()) {
      if (type && pkg.type !== type) continue;
      if (company && pkg.company.toLowerCase().indexOf(company.toLowerCase()) === -1) continue;
      if (exclC.length) {
        let ex = false;
        for (const c of exclC) if (pkg.company.toLowerCase() === c.toLowerCase()) {
          ex = true;
          break;
        }
        if (ex) continue;
      }
      if (text) {
        const pname = pkg.name.toLowerCase();
        const ptokens = tokenize(pkg.name);
        let match = false;
        if (fullWord) {
          match = pname === lowerText;
        } else if (tokens.length > 1) {
          match = tokens.every(function(t) {
            return pname.indexOf(t) !== -1 || ptokens.some(function(pt) {
              return pt.indexOf(t) === 0;
            }) || pinyin.pyMatch(pkg.name, t);
          });
        } else {
          match = pname.indexOf(lowerText) !== -1 || pinyin.pyMatch(pkg.name, lowerText);
        }
        if (!match) continue;
      }
      let mv = pkg.versions.slice();
      if (version) mv = mv.filter(function(v) {
        return v.version === version;
      });
      if (exclV.length) mv = mv.filter(function(v) {
        return exclV.indexOf(v.version) === -1;
      });
      if (!mv.length) continue;
      results.push(Object.assign({}, pkg, {
        versions: allVersions ? mv : [mv[mv.length - 1]],
        latest: mv[mv.length - 1]
      }));
    }
    return results;
  }
  function editDistance(a, b) {
    a = String(a).toLowerCase();
    b = String(b).toLowerCase();
    const alen = a.length, blen = b.length;
    if (alen === 0) return blen;
    if (blen === 0) return alen;
    const prev = new Array(blen + 1);
    const cur = new Array(blen + 1);
    for (let j = 0; j <= blen; j++) prev[j] = j;
    for (let i = 1; i <= alen; i++) {
      cur[0] = i;
      for (let j = 1; j <= blen; j++) {
        const cost = a[i - 1] === b[j - 1] ? 0 : 1;
        cur[j] = Math.min(cur[j - 1] + 1, prev[j] + 1, prev[j - 1] + cost);
      }
      for (let j = 0; j <= blen; j++) prev[j] = cur[j];
    }
    return prev[blen];
  }
  function similarity(input, target, display) {
    const a = String(input).toLowerCase();
    const b = String(target).toLowerCase();
    const at = tokenize(a);
    const bt = tokenize(b);
    if (a === b) return 0;
    if (b.indexOf(a) === 0) return 0.5 - a.length * 0.05;
    if (b.indexOf(a) !== -1) return 1 - a.length * 0.1;
    if (a.indexOf(b) !== -1) return 1.5;
    if (at.length > 1) {
      const allMatch = at.every(function(t) {
        return b.indexOf(t) !== -1 || bt.some(function(x) {
          return x.indexOf(t) === 0;
        });
      });
      if (allMatch) return 1.5 + (10 - Math.min(at.length, 10)) * 0.1;
    }
    if (at.length === 1) {
      const t = at[0];
      if (bt.some(function(x) {
        return x.indexOf(t) === 0;
      })) {
        return 2 - t.length * 0.1;
      }
    }
    if (display && pinyin.pyMatch(display, a)) {
      return 2.5 - Math.min(a.length, 10) * 0.05;
    }
    const d = editDistance(a, b);
    const maxLen = Math.max(a.length, b.length) || 1;
    return 3 + d / maxLen * 5;
  }
  function suggest(name, limit) {
    if (!name) return [];
    limit = limit || 5;
    const all = listPackages();
    if (!all.length) return [];
    const scored = all.map(function(p) {
      return { name: p.name, score: similarity(name, p.name, p.name) };
    });
    scored.sort(function(a, b) {
      return a.score - b.score;
    });
    const best = scored[0].score;
    const TOLERANCE = 0.05;
    const top = scored.filter(function(s) {
      return s.score - best <= TOLERANCE;
    });
    if (best > 5) return top.slice(0, 3);
    return top.slice(0, limit);
  }
  module2.exports = {
    loadUrls,
    listPackages,
    find,
    findFuzzy,
    findByFile,
    pickForCurrentPlatform,
    stats,
    search,
    suggest,
    tokenize,
    URL_FILE
  };
});
module.exports = runtime.requireModule("src/sources.js");
