/* src/dl.js - expanded from InfinityPackageManager/InfinityPackageManager/bundle.js.
 * Regenerate with: node work/ipm-expand.mjs
 */
"use strict";
var runtime = require("./_bundle-runtime.js");
var requireModule = runtime.requireModule;
runtime.define("src/dl.js", function (exports2, module2) {
  "use strict";
  var fs = require("fs");
  var path2 = require("path");
  var http = require("http");
  var https = require("https");
  var { spawn, execSync } = require("child_process");
  function humanSpeed(bps) {
    if (!isFinite(bps) || bps <= 0) return "0B/s";
    if (bps >= 1073741824) return (bps / 1073741824).toFixed(2) + "GB/s";
    if (bps >= 1048576) return (bps / 1048576).toFixed(2) + "MB/s";
    if (bps >= 1024) return (bps / 1024).toFixed(1) + "KB/s";
    return bps.toFixed(0) + "B/s";
  }
  function humanSize(n) {
    if (n == null || n === 0) return "0B";
    const u = ["B", "KB", "MB", "GB", "TB"];
    let v = Number(n), i = 0;
    while (v >= 1024 && i < u.length - 1) {
      v /= 1024;
      i++;
    }
    return (i === 0 ? v.toFixed(0) : v.toFixed(v < 10 ? 1 : 0)) + u[i];
  }
  function humanEta(sec) {
    if (!isFinite(sec) || sec < 0 || sec > 604800) return "--:--";
    const s = Math.floor(sec);
    const h = Math.floor(s / 3600);
    const m = Math.floor(s % 3600 / 60);
    const ss = s % 60;
    if (h > 0) return h + ":" + String(m).padStart(2, "0") + ":" + String(ss).padStart(2, "0");
    return m + ":" + String(ss).padStart(2, "0");
  }
  function createBar() {
    if (global.__ipm_shell) return null;
    if (!process.stdout.isTTY) return null;
    let startedAt = 0;
    let lastDraw = 0;
    const window = [];
    const WINDOW_MS = 3e3;
    function draw(recv, total) {
      const now = Date.now();
      if (now - lastDraw < 80) return;
      lastDraw = now;
      window.push({ t: now, b: recv });
      while (window.length && now - window[0].t > WINDOW_MS) window.shift();
      let speed = 0;
      if (window.length >= 2) {
        const first = window[0], last = window[window.length - 1];
        const dt = (last.t - first.t) / 1e3;
        if (dt > 0) speed = (last.b - first.b) / dt;
      } else if (startedAt > 0) {
        const dt = (now - startedAt) / 1e3;
        if (dt > 0) speed = recv / dt;
      }
      const done = total > 0 && recv >= total;
      const pct = total > 0 ? Math.min(recv / total, 1) : 0;
      const eta = done || total <= 0 || speed <= 0 ? 0 : (total - recv) / speed;
      const speedStr = done ? "\u5B8C\u6210\u4E2D" : humanSpeed(speed);
      const head = speedStr + "  Total:" + humanSize(total) + "  ETA:" + humanEta(eta) + "  " + Math.floor(pct * 100) + "%";
      process.stdout.write("\r\x1B[K" + head);
    }
    return {
      start: function() {
        startedAt = Date.now();
      },
      update: draw,
      done: function(recv, total) {
        draw(recv, total);
        process.stdout.write("\n");
      },
      abort: function() {
        process.stdout.write("\r\x1B[K");
      }
    };
  }
  function requestHead(url, redirect) {
    if (redirect === void 0) redirect = 0;
    return new Promise(function(resolve, reject) {
      if (redirect > 6) return reject(new Error("Too many redirects"));
      let u;
      try {
        u = new URL(url);
      } catch (e) {
        return reject(e);
      }
      const lib = u.protocol === "http:" ? http : https;
      const req = lib.request({
        protocol: u.protocol,
        hostname: u.hostname,
        port: u.port || void 0,
        path: u.pathname + u.search,
        method: "HEAD",
        headers: { "user-agent": "InfinityPackageManager/1.0.0", "accept": "*/*" }
      }, function(res) {
        if ([301, 302, 303, 307, 308].indexOf(res.statusCode) >= 0 && res.headers.location) {
          res.resume();
          return resolve(requestHead(new URL(res.headers.location, url).toString(), redirect + 1));
        }
        resolve({
          status: res.statusCode,
          size: parseInt(res.headers["content-length"] || "0", 10) || 0,
          acceptRanges: String(res.headers["accept-ranges"] || "").toLowerCase() === "bytes"
        });
      });
      req.on("error", reject);
      req.setTimeout(15e3, function() {
        req.destroy(new Error("HEAD timeout"));
      });
      req.end();
    });
  }
  function findAria2c() {
    const exeDir = path2.dirname(process.execPath);
    const candidates = [
      path2.join(exeDir, "aria2c.exe"),
      path2.join(exeDir, "bin", "aria2c.exe")
    ];
    try {
      const config = requireModule("src/config.js");
      candidates.push(path2.join(config.ROOT, "aria2c.exe"));
      candidates.push(path2.join(config.ROOT, "bin", "aria2c.exe"));
    } catch (_) {
    }
    candidates.push(path2.resolve(__dirname, "..", "bin", "aria2c.exe"));
    for (const c of candidates) {
      try {
        if (fs.existsSync(c)) return c;
      } catch (_) {
      }
    }
    try {
      const out = execSync("where aria2c.exe", { encoding: "utf8", windowsHide: true, timeout: 2e3 });
      const first = out.split(/\r?\n/)[0].trim();
      if (first && fs.existsSync(first)) return first;
    } catch (_) {
    }
    return null;
  }
  async function downloadViaAria2(aria2Path, url, dest, task, bar, threads) {
    const dir = path2.dirname(dest);
    const file = path2.basename(dest);
    try {
      fs.mkdirSync(dir, { recursive: true });
    } catch (_) {
    }
    let expected = 0;
    try {
      expected = (await requestHead(url)).size || 0;
    } catch (_) {
    }
    const N = Math.max(2, Math.min(threads || 16, 32));
    const args2 = [
      "-x",
      String(N),
      "-s",
      String(N),
      "-k",
      "1M",
      "--console-log-level=warn",
      "--summary-interval=0",
      "--allow-overwrite=true",
      "--auto-file-renaming=false",
      "--max-tries=5",
      "--retry-wait=3",
      "-d",
      dir,
      "-o",
      file,
      url
    ];
    return new Promise(function(resolve, reject) {
      let child;
      try {
        child = spawn(aria2Path, args2, { windowsHide: true, stdio: ["ignore", "ignore", "pipe"] });
      } catch (e) {
        return reject(new Error("aria2c spawn failed: " + e.message));
      }
      let stderrBuf = "";
      child.on("error", function(err) {
        reject(new Error("aria2c launch failed: " + err.message));
      });
      if (child.stderr) {
        child.stderr.on("data", function(c) {
          stderrBuf += String(c);
          if (stderrBuf.length > 4096) stderrBuf = stderrBuf.slice(-2048);
        });
      }
      if (task) {
        task.abortFn = function() {
          try {
            child.kill("SIGKILL");
          } catch (_) {
          }
        };
      }
      bar && bar.start();
      const poll = setInterval(function() {
        try {
          if (!fs.existsSync(dest)) return;
          const size = fs.statSync(dest).size;
          if (task) task.bytes = size;
          bar && bar.update(size, expected);
        } catch (_) {
        }
      }, 300);
      child.on("exit", function(code) {
        clearInterval(poll);
        if (task) task.abortFn = null;
        if (code !== 0) {
          const msg = stderrBuf.trim().split(/\r?\n/).pop() || "exit code " + code;
          return reject(new Error("aria2c: " + msg));
        }
        let finalSize = 0;
        try {
          finalSize = fs.statSync(dest).size;
        } catch (_) {
        }
        if (expected > 0 && finalSize !== expected) {
          return reject(new Error("\u6587\u4EF6\u4E0D\u5B8C\u6574: " + finalSize + "/" + expected));
        }
        if (task) task.bytes = finalSize;
        bar && bar.done(finalSize, expected || finalSize);
        resolve(dest);
      });
    });
  }
  function downloadSegment(url, dest, startByte, endByte, redirect, onData) {
    if (redirect === void 0) redirect = 0;
    return new Promise(function(resolve, reject) {
      if (redirect > 6) return reject(new Error("Too many redirects"));
      let u;
      try {
        u = new URL(url);
      } catch (e) {
        return reject(e);
      }
      const lib = u.protocol === "http:" ? http : https;
      const headers = { "user-agent": "InfinityPackageManager/1.0.0", "accept": "*/*", "accept-encoding": "identity" };
      if (startByte != null) headers.range = "bytes=" + startByte + "-" + endByte;
      const req = lib.request({
        protocol: u.protocol,
        hostname: u.hostname,
        port: u.port || void 0,
        path: u.pathname + u.search,
        method: "GET",
        headers
      }, function(res) {
        if ([301, 302, 303, 307, 308].indexOf(res.statusCode) >= 0 && res.headers.location) {
          res.resume();
          return resolve(downloadSegment(url, dest, startByte, endByte, redirect + 1, onData));
        }
        if (res.statusCode >= 400) {
          res.resume();
          return reject(new Error("HTTP " + res.statusCode));
        }
        const ws = fs.createWriteStream(dest, startByte != null ? { flags: "a" } : {});
        res.on("data", function(chunk) {
          onData && onData(chunk.length);
        });
        res.pipe(ws);
        ws.on("finish", resolve);
        ws.on("error", reject);
        res.on("error", reject);
      });
      req.on("error", reject);
      req.setTimeout(6e5, function() {
        req.destroy(new Error("Timeout"));
      });
      req.end();
    });
  }
  async function downloadMultiThread(url, dest, task, bar, threads) {
    const head = await requestHead(url);
    if (head.status >= 400) throw new Error("HTTP " + head.status);
    const total = head.size || 0;
    if (task) task.total = total;
    bar && bar.start();
    if (!head.acceptRanges || !total || total < 4 * 1024 * 1024) {
      let recv = 0;
      await downloadSegment(url, dest, null, null, 0, function(n) {
        recv += n;
        if (task) task.bytes = recv;
        bar && bar.update(recv, total);
      });
      bar && bar.done(recv, total);
      return dest;
    }
    const activeReqs = [];
    if (task) {
      task.abortFn = function() {
        for (const r of activeReqs) {
          try {
            r.destroy(new Error("Aborted"));
          } catch (_) {
          }
        }
      };
    }
    const N = Math.max(2, Math.min(threads || 8, 16));
    const segSize = Math.ceil(total / N);
    const parts = [];
    for (let i = 0; i < N; i++) {
      const start = i * segSize;
      const end = Math.min(start + segSize - 1, total - 1);
      if (start >= total) break;
      parts.push({ start, end, tmp: dest + ".part" + i });
    }
    let doneBytes = 0;
    const progress = parts.map(function() {
      return 0;
    });
    await Promise.all(parts.map(function(p, i) {
      return downloadSegment(url, p.tmp, p.start, p.end, 0, function(n) {
        progress[i] += n;
        doneBytes = progress.reduce(function(a, b) {
          return a + b;
        }, 0);
        if (task) task.bytes = doneBytes;
        bar && bar.update(doneBytes, total);
      });
    }));
    const wfd = fs.createWriteStream(dest);
    for (const p of parts) {
      await new Promise(function(resolve, reject) {
        const rfd = fs.createReadStream(p.tmp);
        rfd.pipe(wfd, { end: false });
        rfd.on("end", resolve);
        rfd.on("error", reject);
      });
      try {
        fs.unlinkSync(p.tmp);
      } catch (_) {
      }
    }
    wfd.end();
    await new Promise(function(r) {
      wfd.on("finish", r);
    });
    bar && bar.done(total, total);
    return dest;
  }
  async function download(url, dest, options) {
    options = options || {};
    const task = options.task || null;
    const showBar = options.progress !== false;
    const threads = options.threads || 16;
    const expected = Number(options.expectedSize) || 0;
    try {
      fs.mkdirSync(path2.dirname(dest), { recursive: true });
    } catch (_) {
    }
    if (fs.existsSync(dest)) {
      const curSize = fs.statSync(dest).size;
      if (expected > 0 && curSize === expected) {
        if (task) {
          task.bytes = curSize;
          task.total = curSize;
        }
        return dest;
      }
      if (expected > 0 && curSize !== expected) {
        if (showBar && !global.__ipm_shell) console.log("  \u6B8B\u6587\u4EF6 " + humanSize(curSize) + " \u2260 " + humanSize(expected) + "\uFF0C\u5220\u9664\u91CD\u4E0B");
        try {
          fs.unlinkSync(dest);
        } catch (_) {
        }
      }
      if (expected === 0 && curSize > 0) {
        if (task) {
          task.bytes = curSize;
          task.total = curSize;
        }
        return dest;
      }
    }
    const bar = showBar ? createBar() : null;
    const aria2Path = findAria2c();
    if (aria2Path) {
      if (showBar && !global.__ipm_shell) console.log("  \u4F7F\u7528 aria2c (" + threads + " \u7EBF\u7A0B)");
      try {
        return await downloadViaAria2(aria2Path, url, dest, task, bar, threads);
      } catch (e) {
        if (showBar && !global.__ipm_shell) console.log("  aria2c \u5931\u8D25\uFF0C\u56DE\u9000\u591A\u7EBF\u7A0B: " + e.message);
        try {
          fs.unlinkSync(dest);
        } catch (_) {
        }
        try {
          fs.unlinkSync(dest + ".aria2");
        } catch (_) {
        }
      }
    } else if (showBar && !global.__ipm_shell) {
      console.log("  aria2c.exe \u672A\u627E\u5230\uFF0C\u4F7F\u7528\u5185\u7F6E\u591A\u7EBF\u7A0B");
    }
    const r = await downloadMultiThread(url, dest, task, bar, threads);
    if (expected > 0) {
      const finalSize = fs.statSync(dest).size;
      if (finalSize !== expected) {
        try {
          fs.unlinkSync(dest);
        } catch (_) {
        }
        throw new Error("\u4E0B\u8F7D\u6587\u4EF6\u4E0D\u5B8C\u6574: " + finalSize + "/" + expected);
      }
    }
    return r;
  }
  module2.exports = { download, findAria2c };
});
module.exports = runtime.requireModule("src/dl.js");
