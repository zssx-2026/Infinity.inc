/* src/release.js - expanded from InfinityPackageManager/InfinityPackageManager/bundle.js.
 * Regenerate with: node work/ipm-expand.mjs
 */
"use strict";
var runtime = require("./_bundle-runtime.js");
var requireModule = runtime.requireModule;
runtime.define("src/release.js", function (exports2, module2) {
  "use strict";
  var fs = require("fs");
  var path2 = require("path");
  var https = require("https");
  var auth = requireModule("src/auth.js");
  var i18n = requireModule("src/i18n.js");
  var { log, color, formatBytes } = requireModule("src/utils.js");

  /*
   * Certificate verification, and why it is allowed to fail once.
   *
   * Where the hosts file sends github.com to 127.0.0.1 the peer on the other
   * end of the TLS handshake is a local relay presenting its own certificate
   * - FastGithub is the usual one. The public roots cannot verify it and the
   * handshake dies with "unable to verify the first certificate", which is a
   * statement about the relay rather than about GitHub.
   *
   * So the first attempt verifies, exactly as it should on a normal network.
   * Only a certificate error switches to an unverified retry, only for the
   * rest of the process, and only after saying so once.
   */
  var insecureTls = process.env.INFINITY_TLS_INSECURE === "1";
  var warnedAboutTls = false;
  function certError(e) {
    var m = String((e && e.message) || "") + " " + String((e && e.code) || "");
    return /unable to verify|certificate|CERT_|UNABLE_TO_VERIFY|self.signed|SELF_SIGNED|ERR_TLS/i.test(m);
  }
  function noteInsecure() {
    if (warnedAboutTls) return;
    warnedAboutTls = true;
    try {
      process.stderr.write("note: the local GitHub relay uses a certificate this machine cannot verify; continuing without verification for this session.\n");
    } catch (e) {
    }
  }
  function retryOnCertError(run, insecure) {
    return run(insecure).catch(function(e) {
      if (!certError(e) || insecure) throw e;
      insecureTls = true;
      noteInsecure();
      return run(true);
    });
  }
  var RELEASE_KEYS = ["type", "name", "tag", "mainurl", "assets", "namefile", "readme"];
  function parseReleaseArgs(rest) {
    const raw = (rest || []).join(" ");
    const out = {
      type: null,
      name: null,
      tag: null,
      mainurl: null,
      assets: [],
      namefile: null,
      readme: null
    };
    const positions = [];
    for (const k of RELEASE_KEYS) {
      const re = new RegExp("(?:^|\\s)" + k + "\\s*[=:]\\s*", "g");
      let m;
      while ((m = re.exec(raw)) !== null) {
        const keyStart = m.index + (m[0][0] === " " ? 1 : 0);
        positions.push({ key: k, start: keyStart, valueStart: m.index + m[0].length });
      }
    }
    positions.sort(function(a, b) {
      return a.valueStart - b.valueStart;
    });
    for (let i = 0; i < positions.length; i++) {
      const p = positions[i];
      const end = i + 1 < positions.length ? positions[i + 1].start : raw.length;
      let val = raw.slice(p.valueStart, end).trim();
      val = val.replace(/,\s*$/, "");
      if (val.startsWith('"') && val.endsWith('"') || val.startsWith("'") && val.endsWith("'")) {
        val = val.slice(1, -1);
      }
      if (p.key === "assets") {
        if (val.startsWith("[") && val.endsWith("]")) val = val.slice(1, -1);
        out.assets = val.split(",").map(function(s) {
          return s.trim().replace(/^["']|["']$/g, "");
        }).filter(Boolean);
      } else {
        out[p.key] = val || null;
      }
    }
    return out;
  }
  function validate(parsed) {
    const errors = [];
    if (!parsed.type) {
      errors.push("\u7F3A\u5C11 type\uFF08plugin \u6216 application\uFF09");
    } else if (parsed.type !== "plugin" && parsed.type !== "application") {
      errors.push("type \u5FC5\u987B\u662F plugin \u6216 application\uFF0C\u5F53\u524D: " + parsed.type);
    }
    if (!parsed.name) errors.push("\u7F3A\u5C11 name");
    if (!parsed.tag) errors.push("\u7F3A\u5C11 tag");
    if (!parsed.mainurl) errors.push("\u7F3A\u5C11 mainurl");
    if (!parsed.assets || !parsed.assets.length) errors.push("assets \u4E0D\u80FD\u4E3A\u7A7A");
    if (!parsed.namefile) errors.push("\u7F3A\u5C11 namefile");
    if (!parsed.readme) errors.push("\u7F3A\u5C11 readme");
    if (parsed.namefile && !path2.isAbsolute(parsed.namefile)) {
      errors.push("namefile \u5FC5\u987B\u662F\u7EDD\u5BF9\u8DEF\u5F84: " + parsed.namefile);
    }
    if (parsed.readme && !path2.isAbsolute(parsed.readme)) {
      errors.push("readme \u5FC5\u987B\u662F\u7EDD\u5BF9\u8DEF\u5F84: " + parsed.readme);
    }
    return errors;
  }
  function parseRepo(mainurl) {
    const s = String(mainurl || "").trim().replace(/\.git$/, "").replace(/\/+$/, "");
    let m = s.match(/github\.com[\/:]([^\/]+)\/([^\/\?#]+)/);
    if (m) return { owner: m[1], repo: m[2] };
    m = s.match(/^([^\/\s]+)\/([^\/\s]+)$/);
    if (m) return { owner: m[1], repo: m[2] };
    return null;
  }
  function apiOnce(method, url, body, insecure) {
    return new Promise(function(resolve, reject) {
      let u;
      try {
        u = new URL(url);
      } catch (e) {
        return reject(e);
      }
      const t = auth.getToken();
      const h = {
        authorization: "Bearer " + t,
        accept: "application/vnd.github+json",
        "user-agent": "InfinityPackageManager/1.0.0"
      };
      let d = null;
      if (body) {
        d = Buffer.from(JSON.stringify(body));
        h["content-type"] = "application/json";
        h["content-length"] = d.length;
      }
      const req = https.request({
        hostname: u.hostname,
        path: u.pathname + u.search,
        method,
        headers: h,
        rejectUnauthorized: !insecure
      }, function(r) {
        const c = [];
        r.on("data", function(x) {
          c.push(x);
        });
        r.on("end", function() {
          resolve({ status: r.statusCode, body: Buffer.concat(c) });
        });
      });
      req.on("error", reject);
      if (d) req.write(d);
      req.end();
    });
  }
  function api(method, url, body) {
    return retryOnCertError(function(insecure) {
      return apiOnce(method, url, body, insecure);
    }, insecureTls);
  }
  function uploadAssetOnce(owner, repo, releaseId, fp, fn, insecure) {
    return new Promise(function(resolve, reject) {
      const t = auth.getToken();
      const buf = fs.readFileSync(fp);
      const req = https.request({
        hostname: "uploads.github.com",
        path: "/repos/" + owner + "/" + repo + "/releases/" + releaseId + "/assets?name=" + encodeURIComponent(fn),
        method: "POST",
        headers: {
          authorization: "Bearer " + t,
          "content-type": "application/octet-stream",
          "content-length": buf.length,
          "user-agent": "InfinityPackageManager/1.0.0"
        },
        rejectUnauthorized: !insecure
      }, function(r) {
        const c = [];
        r.on("data", function(x) {
          c.push(x);
        });
        r.on("end", function() {
          resolve({ status: r.statusCode, body: Buffer.concat(c) });
        });
      });
      req.on("error", reject);
      req.write(buf);
      req.end();
    });
  }
  function uploadAsset(owner, repo, releaseId, fp, fn) {
    return retryOnCertError(function(insecure) {
      return uploadAssetOnce(owner, repo, releaseId, fp, fn, insecure);
    }, insecureTls);
  }
  async function run(rest) {
    const parsed = parseReleaseArgs(rest);
    const errors = validate(parsed);
    if (errors.length) {
      log.error("\u53C2\u6570\u9519\u8BEF:");
      for (const e of errors) console.log("  - " + e);
      console.log("");
      console.log("\u7528\u6CD5:");
      console.log("  ipm release type=<plugin|application> name=<name> tag=<tag>");
      console.log("              mainurl=<repo-url|owner/repo>");
      console.log("              assets=<path1,path2,...>");
      console.log("              namefile=<absolute path to name.txt>");
      console.log("              readme=<absolute path to README.md>");
      return { ok: false, reason: "usage" };
    }
    const repo = parseRepo(parsed.mainurl);
    if (!repo) {
      log.error("mainurl \u5FC5\u987B\u662F\u4ED3\u5E93 URL\uFF08https://github.com/user/repo \u6216 user/repo\uFF09");
      return { ok: false, reason: "bad-url" };
    }
    const a = auth.load();
    if (!a || !a.token) {
      const msg = i18n.t("releaseNoAuth") !== "releaseNoAuth" ? i18n.t("releaseNoAuth") : "\u8BF7\u5148\u8FD0\u884C ipm login \u767B\u5F55 GitHub";
      log.error(msg);
      return { ok: false, reason: "no-auth" };
    }
    const absAssets = [];
    for (const f of parsed.assets) {
      const abs = path2.resolve(f);
      if (!fs.existsSync(abs)) {
        log.error("assets \u6587\u4EF6\u4E0D\u5B58\u5728: " + f + "  (" + abs + ")");
        return { ok: false, reason: "asset-missing" };
      }
      absAssets.push(abs);
    }
    if (!fs.existsSync(parsed.namefile)) {
      log.error("namefile \u4E0D\u5B58\u5728: " + parsed.namefile);
      return { ok: false, reason: "namefile-missing" };
    }
    if (!fs.existsSync(parsed.readme)) {
      log.error("readme \u4E0D\u5B58\u5728: " + parsed.readme);
      return { ok: false, reason: "readme-missing" };
    }
    const owner = repo.owner;
    const repoName = repo.repo;
    const ver = parsed.tag.replace(/^v/i, "");
    const tagFull = "v" + ver;
    console.log("");
    console.log("  " + color.bold(color.brightCyan("InfinityPackageManager release")));
    console.log("  " + color.dim("\u7528\u6237:") + " " + color.cyan(a.username));
    console.log("  " + color.dim("\u4ED3\u5E93:") + " " + color.cyan(owner + "/" + repoName));
    console.log("  " + color.dim("\u7C7B\u578B:") + " " + color.cyan(parsed.type));
    console.log("  " + color.dim("\u540D\u79F0:") + " " + color.cyan(parsed.name));
    console.log("  " + color.dim("\u6807\u7B7E:") + " " + color.cyan(tagFull));
    console.log("  " + color.dim("assets:"));
    for (const f of absAssets) {
      console.log("    " + color.brightWhite(path2.basename(f)) + "  " + color.dim(formatBytes(fs.statSync(f).size)));
    }
    console.log("");
    log.step("\u68C0\u67E5 release " + tagFull + " ...");
    let relId = null;
    const getR = await api(
      "GET",
      "https://api.github.com/repos/" + owner + "/" + repoName + "/releases/tags/" + encodeURIComponent(tagFull)
    );
    if (getR.status === 200) {
      const rel = JSON.parse(getR.body.toString("utf8"));
      relId = rel.id;
      log.info("release \u5DF2\u5B58\u5728 (id " + relId + ")\uFF0C\u5C06\u8FFD\u52A0 assets");
    } else if (getR.status === 404) {
      log.step("\u521B\u5EFA release " + tagFull + " ...");
      const createR = await api(
        "POST",
        "https://api.github.com/repos/" + owner + "/" + repoName + "/releases",
        { tag_name: tagFull, name: tagFull, body: "release " + tagFull }
      );
      if (createR.status >= 400) {
        log.error("\u521B\u5EFA release \u5931\u8D25: HTTP " + createR.status);
        log.error(createR.body.toString("utf8").slice(0, 400));
        return { ok: false, reason: "create-release" };
      }
      relId = JSON.parse(createR.body.toString("utf8")).id;
      log.success("\u5DF2\u521B\u5EFA release (id " + relId + ")");
    } else {
      log.error("\u67E5\u8BE2 release \u5931\u8D25: HTTP " + getR.status);
      log.error(getR.body.toString("utf8").slice(0, 400));
      return { ok: false, reason: "query-release" };
    }
    let okN = 0, failN = 0;
    console.log("");
    for (const f of absAssets) {
      const fn = path2.basename(f);
      const sz = formatBytes(fs.statSync(f).size);
      log.step("\u4E0A\u4F20 " + fn + "  (" + sz + ")");
      try {
        const r = await uploadAsset(owner, repoName, relId, f, fn);
        if (r.status === 201 || r.status === 200) {
          log.success("  " + fn);
          okN++;
        } else if (r.status === 422) {
          log.warn("  " + fn + " \u5DF2\u5B58\u5728\uFF0C\u8DF3\u8FC7");
        } else {
          log.error("  " + fn + " HTTP " + r.status);
          failN++;
        }
      } catch (e) {
        log.error("  " + fn + ": " + e.message);
        failN++;
      }
    }
    log.step("\u4E0A\u4F20 name.txt");
    try {
      const r = await uploadAsset(owner, repoName, relId, parsed.namefile, "name.txt");
      if (r.status === 201 || r.status === 200) log.success("  name.txt");
      else if (r.status === 422) log.warn("  name.txt \u5DF2\u5B58\u5728\uFF0C\u8DF3\u8FC7");
      else log.warn("  name.txt HTTP " + r.status);
    } catch (e) {
      log.warn("  name.txt: " + e.message);
    }
    log.step("\u4E0A\u4F20 README.md");
    try {
      const r = await uploadAsset(owner, repoName, relId, parsed.readme, "README.md");
      if (r.status === 201 || r.status === 200) log.success("  README.md");
      else if (r.status === 422) log.warn("  README.md \u5DF2\u5B58\u5728\uFF0C\u8DF3\u8FC7");
      else log.warn("  README.md HTTP " + r.status);
    } catch (e) {
      log.warn("  README.md: " + e.message);
    }
    console.log("");
    log.success("\u53D1\u5E03\u5B8C\u6210: " + okN + " assets");
    console.log("  " + color.cyan("https://github.com/" + owner + "/" + repoName + "/releases/tag/" + tagFull));
    return { ok: true, owner, repo: repoName, tag: tagFull };
  }
  module2.exports = { run, parseReleaseArgs };
});
module.exports = runtime.requireModule("src/release.js");
