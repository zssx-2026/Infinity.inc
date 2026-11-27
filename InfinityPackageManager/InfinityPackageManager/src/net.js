/* src/net.js - expanded from InfinityPackageManager/InfinityPackageManager/bundle.js.
 * Regenerate with: node work/ipm-expand.mjs
 */
"use strict";
var runtime = require("./_bundle-runtime.js");
var requireModule = runtime.requireModule;
runtime.define("src/net.js", function (exports2, module2) {
  "use strict";
  var http = require("http");
  var https = require("https");
  var fs = require("fs");
  var path2 = require("path");
  var config = requireModule("src/config.js");
  var { ensureDir } = requireModule("src/utils.js");
  function t(key, fallback) {
    try {
      return requireModule("src/i18n.js").t(key);
    } catch (_) {
      return fallback || key;
    }
  }
  function getRetries() {
    return Number(config.get("network.retries")) || 4;
  }
  function getRetryDelay() {
    return Number(config.get("network.retryDelayMs")) || 800;
  }
  function getTimeout() {
    return Number(config.get("network.timeoutMs")) || 3e4;
  }
  function sleep(ms) {
    return new Promise(function(r) {
      setTimeout(r, ms);
    });
  }
  function authHeaders(extra) {
    const h = Object.assign({
      "user-agent": "InfinityPackageManager/1.0.0",
      "accept": "*/*",
      "accept-encoding": "identity",
      "connection": "close"
    }, extra || {});
    const token = process.env['gittoken_zssx-2026_1'] || process.env.GITHUB_TOKEN || process.env.GH_TOKEN || config.get("github.token");
    if (token) h.authorization = "Bearer " + token;
    return h;
  }
  function requestOnce(url, options) {
    options = options || {};
    return new Promise(function(resolve, reject) {
      let u;
      try {
        u = new URL(url);
      } catch (e) {
        return reject(new Error("Invalid URL: " + url));
      }
      const lib = u.protocol === "http:" ? http : https;
      const req = lib.request({
        protocol: u.protocol,
        hostname: u.hostname,
        port: u.port || void 0,
        path: u.pathname + u.search,
        method: options.method || "GET",
        headers: Object.assign(authHeaders(), options.headers || {})
      }, function(res) {
        const chunks = [];
        res.on("data", function(c) {
          chunks.push(c);
        });
        res.on("end", function() {
          resolve({ statusCode: res.statusCode, headers: res.headers, body: Buffer.concat(chunks) });
        });
        res.on("error", reject);
      });
      req.on("error", reject);
      req.setTimeout(getTimeout(), function() {
        req.destroy(new Error("Timeout"));
      });
      req.end();
    });
  }
  function retryLog(msg, attempt, total) {
    console.log("\x1B[33m!\x1B[0m " + msg + " (" + (attempt + 1) + "/" + total + ")");
  }
  async function httpGetWithRetry(url, options, redirect) {
    options = options || {};
    redirect = redirect || 0;
    if (redirect > 6) throw new Error("Too many redirects: " + url);
    const retries = getRetries();
    const baseDelay = getRetryDelay();
    let lastErr = null;
    for (let attempt = 0; attempt <= retries; attempt++) {
      try {
        const res = await requestOnce(url, options);
        if ([301, 302, 303, 307, 308].indexOf(res.statusCode) >= 0 && res.headers.location) {
          return await httpGetWithRetry(new URL(res.headers.location, url).toString(), options, redirect + 1);
        }
        if (res.statusCode >= 500) {
          lastErr = new Error("HTTP " + res.statusCode + ": " + url);
          if (attempt < retries) {
            retryLog(t("logRetryHttp") + " HTTP " + res.statusCode, attempt, retries);
            await sleep(baseDelay * Math.pow(2, attempt));
            continue;
          }
          throw lastErr;
        }
        return res;
      } catch (err) {
        lastErr = err;
        if (attempt < retries) {
          retryLog(t("logRetryErr") + " " + err.message, attempt, retries);
          await sleep(baseDelay * Math.pow(2, attempt));
          continue;
        }
        throw err;
      }
    }
    throw lastErr || new Error("Request failed");
  }
  async function downloadWithRetry(url, dest, options) {
    options = options || {};
    const retries = getRetries();
    const baseDelay = getRetryDelay();
    let lastErr = null;
    for (let attempt = 0; attempt <= retries; attempt++) {
      try {
        return await requireModule("src/dl.js").download(url, dest, options);
      } catch (err) {
        lastErr = err;
        try {
          fs.unlinkSync(dest);
        } catch (_) {
        }
        try {
          const dir = path2.dirname(dest);
          const base = path2.basename(dest);
          for (const f of fs.readdirSync(dir)) {
            if (f.indexOf(base + ".part") === 0) {
              try {
                fs.unlinkSync(path2.join(dir, f));
              } catch (_) {
              }
            }
          }
        } catch (_) {
        }
        if (err && /Aborted/.test(err.message)) throw err;
        if (attempt < retries) {
          retryLog(t("logRetryErr") + " " + err.message, attempt, retries);
          await sleep(baseDelay * Math.pow(2, attempt));
          continue;
        }
        throw err;
      }
    }
    throw lastErr || new Error("Download failed");
  }
  module2.exports = {
    authHeaders,
    httpGetWithRetry,
    downloadWithRetry,
    sleep
  };
});
module.exports = runtime.requireModule("src/net.js");
