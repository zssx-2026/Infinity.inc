/* src/utils.js - expanded from InfinityPackageManager/InfinityPackageManager/bundle.js.
 * Regenerate with: node work/ipm-expand.mjs
 */
"use strict";
var runtime = require("./_bundle-runtime.js");
var requireModule = runtime.requireModule;
runtime.define("src/utils.js", function (exports2, module2) {
  "use strict";
  var fs = require("fs");
  var path2 = require("path");
  function ensureDir(dir) {
    fs.mkdirSync(dir, { recursive: true });
    return dir;
  }
  function rmrf(t) {
    if (!t) return;
    try {
      fs.rmSync(t, { recursive: true, force: true });
    } catch (_) {
    }
  }
  function copyDir(src, dest) {
    ensureDir(dest);
    for (const e of fs.readdirSync(src, { withFileTypes: true })) {
      const from = path2.join(src, e.name);
      const to = path2.join(dest, e.name);
      if (e.isDirectory()) copyDir(from, to);
      else fs.copyFileSync(from, to);
    }
  }
  function readJson(f, d) {
    try {
      return JSON.parse(fs.readFileSync(f, "utf8"));
    } catch (_) {
      return d === void 0 ? null : d;
    }
  }
  function writeJson(f, d) {
    ensureDir(path2.dirname(f));
    fs.writeFileSync(f, JSON.stringify(d, null, 2) + "\n", "utf8");
  }
  var useColor = Boolean(process.stdout.isTTY) && !process.env.NO_COLOR;
  function wrap(code) {
    return function(t) {
      return useColor ? "\x1B[" + code + "m" + t + "\x1B[0m" : String(t);
    };
  }
  var color = {
    red: wrap(31),
    green: wrap(32),
    yellow: wrap(33),
    blue: wrap(34),
    magenta: wrap(35),
    cyan: wrap(36),
    gray: wrap(90),
    bold: wrap(1),
    dim: wrap(2),
    italic: wrap(3),
    underline: wrap(4),
    brightRed: wrap(91),
    brightGreen: wrap(92),
    brightYellow: wrap(93),
    brightBlue: wrap(94),
    brightMagenta: wrap(95),
    brightCyan: wrap(96),
    brightWhite: wrap(97),
    bgBlue: wrap(44),
    bgMagenta: wrap(45),
    bgCyan: wrap(46)
  };
  function link(text, command) {
    const cmd = String(command || "");
    const osc = "\x1B]8;;ipm:" + encodeURIComponent(cmd) + "\x07";
    const end = "\x1B]8;;\x07";
    const paint = "\x1B[4;36m" + text + "\x1B[0m";
    if (!useColor) return text;
    return osc + paint + end;
  }
  var log = {
    info: function(m) {
      console.log(color.cyan("i") + " " + m);
    },
    success: function(m) {
      console.log(color.green("+") + " " + m);
    },
    warn: function(m) {
      console.log(color.yellow("!") + " " + m);
    },
    error: function(m) {
      console.error(color.red("x") + " " + m);
    },
    step: function(m) {
      console.log(color.blue(">") + " " + m);
    }
  };
  function formatBytes(b) {
    if (b == null) return "-";
    const u = ["B", "KB", "MB", "GB", "TB"];
    let v = Number(b), i = 0;
    while (v >= 1024 && i < u.length - 1) {
      v /= 1024;
      i++;
    }
    return v.toFixed(i === 0 ? 0 : 1) + " " + u[i];
  }
  function clearScreen() {
    process.stdout.write("\x1B[2J\x1B[0;0H");
  }
  module2.exports = {
    ensureDir,
    rmrf,
    copyDir,
    readJson,
    writeJson,
    color,
    log,
    formatBytes,
    clearScreen,
    link
  };
});
module.exports = runtime.requireModule("src/utils.js");
