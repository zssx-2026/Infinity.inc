/* src/shell.js - expanded from InfinityPackageManager/InfinityPackageManager/bundle.js.
 * Regenerate with: node work/ipm-expand.mjs
 */
"use strict";
var runtime = require("./_bundle-runtime.js");
var requireModule = runtime.requireModule;
runtime.define("src/shell.js", function (exports2, module2) {
  "use strict";
  var { dispatch } = requireModule("src/cli.js");
  var proc2 = requireModule("src/process.js");
  var tasks = requireModule("src/tasks.js");
  var i18n = requireModule("src/i18n.js");
  var config = requireModule("src/config.js");
  var versionLib = requireModule("src/version.js");
  var C = {
    reset: "\x1B[0m",
    bold: "\x1B[1m",
    dim: "\x1B[2m",
    red: "\x1B[31m",
    green: "\x1B[32m",
    yellow: "\x1B[33m",
    blue: "\x1B[34m",
    magenta: "\x1B[35m",
    cyan: "\x1B[36m",
    gray: "\x1B[90m",
    brightCyan: "\x1B[96m",
    brightWhite: "\x1B[97m",
    brightGreen: "\x1B[92m",
    brightYellow: "\x1B[93m",
    brightBlue: "\x1B[94m",
    brightRed: "\x1B[91m",
    brightMagenta: "\x1B[95m"
  };
  var MAX_HISTORY = 200;
  var PROMPT = "ipm> ";
  var PROMPT_COL = 5;
  var inputBuf = "";
  var cursorPos = 0;
  var history = [];
  var historyIdx = -1;
  var stdinHandler = null;
  var exiting2 = false;
  var scrollRegionOn = false;
  var scrollBottom = 0;
  var tickTimer = null;
  var origLog;
  var origErr;
  var origWarn;
  function fmtSpeed(bps) {
    if (!isFinite(bps) || bps <= 0) return "0B/s";
    if (bps >= 1073741824) return (bps / 1073741824).toFixed(2) + "GB/s";
    if (bps >= 1048576) return (bps / 1048576).toFixed(2) + "MB/s";
    if (bps >= 1024) return (bps / 1024).toFixed(1) + "KB/s";
    return bps.toFixed(0) + "B/s";
  }
  function fmtSize(n) {
    if (n == null || n === 0) return "0B";
    const u = ["B", "KB", "MB", "GB", "TB"];
    let v = n, i = 0;
    while (v >= 1024 && i < u.length - 1) {
      v /= 1024;
      i++;
    }
    return (i === 0 ? v.toFixed(0) : v.toFixed(v < 10 ? 1 : 0)) + u[i];
  }
  function fmtEta(sec) {
    if (!isFinite(sec) || sec < 0 || sec > 86400) return "--:--";
    const s = Math.floor(sec);
    const h = Math.floor(s / 3600);
    const m = Math.floor(s % 3600 / 60);
    const ss = s % 60;
    if (h > 0) return h + ":" + String(m).padStart(2, "0") + ":" + String(ss).padStart(2, "0");
    return m + ":" + String(ss).padStart(2, "0");
  }
  function setupScrollRegion() {
    if (!process.stdout.isTTY) return;
    const H = process.stdout.rows || 24;
    if (H < 6) {
      scrollRegionOn = false;
      return;
    }
    scrollBottom = H - 2;
    process.stdout.write("\x1B[1;" + scrollBottom + "r");
    process.stdout.write("\x1B[" + scrollBottom + ";1H");
    scrollRegionOn = true;
  }
  function scrollOutput(text) {
    if (!scrollRegionOn) {
      process.stdout.write(String(text) + "\n");
      return;
    }
    const lines = String(text).split("\n");
    for (const line of lines) {
      process.stdout.write("\x1B[" + scrollBottom + ";1H");
      process.stdout.write("\r\x1B[K");
      process.stdout.write(line);
      process.stdout.write("\n");
    }
  }
  function buildStatusLine() {
    const list = tasks.list();
    if (!list.length) return "";
    const W = process.stdout.columns || 80;
    if (list.length > 1) {
      const maxShow = 3;
      const showList = list.slice(0, maxShow);
      const extra = list.length > maxShow ? C.dim + " (+" + (list.length - maxShow) + ")" + C.reset : "";
      const parts = [];
      for (const t2 of showList) {
        const name = t2.name.length > 10 ? t2.name.slice(0, 8) + ".." : t2.name;
        if (t2.type === "download") {
          const pct = t2.total > 0 ? Math.min(t2.bytes / t2.total, 1) : 0;
          parts.push(C.brightCyan + "\u25BC" + C.reset + " " + C.brightWhite + name + C.reset + " " + C.brightGreen + Math.floor(pct * 100) + "%" + C.reset);
        } else {
          parts.push(C.brightMagenta + "\u25A0" + C.reset + " " + C.brightWhite + name + C.reset + " " + C.brightYellow + "\u5B89\u88C5" + C.reset);
        }
      }
      return parts.join(C.dim + "  \xB7  " + C.reset) + extra;
    }
    const t = list[0];
    if (t.type === "download") {
      const pct = t.total > 0 ? Math.min(t.bytes / t.total, 1) : 0;
      const done = t.total > 0 && t.bytes >= t.total;
      const elapsed = Math.max(0.1, (Date.now() - t.started) / 1e3);
      const speed = elapsed > 0 ? t.bytes / elapsed : 0;
      const speedStr = done ? "\u5B8C\u6210\u4E2D" : fmtSpeed(speed);
      const totalStr = fmtSize(t.total);
      const etaStr = done || speed <= 0 ? "--:--" : fmtEta((t.total - t.bytes) / speed);
      const pctStr = Math.floor(pct * 100) + "%";
      const head = C.brightCyan + "\u25BC" + C.reset + " " + C.bold + C.brightWhite + t.name + C.reset + "  " + C.brightGreen + speedStr + C.reset + "  " + C.dim + "Total:" + C.reset + C.brightWhite + totalStr + C.reset + "  " + C.dim + "ETA:" + C.reset + C.brightYellow + etaStr + C.reset + "  " + C.brightMagenta + pctStr + C.reset;
      return head;
    }
    return C.brightMagenta + "\u25A0" + C.reset + " " + C.bold + C.brightWhite + t.name + C.reset + "  " + C.brightYellow + "[\u5B89\u88C5\u4E2D...]" + C.reset;
  }
  function drawBottom() {
    if (!process.stdout.isTTY || !scrollRegionOn) return;
    const H = process.stdout.rows || 24;
    process.stdout.write("\x1B[" + (H - 1) + ";1H\x1B[K");
    const status = buildStatusLine();
    if (status) process.stdout.write(status);
    process.stdout.write("\x1B[" + H + ";1H\x1B[K");
    process.stdout.write(C.brightCyan + PROMPT + C.reset);
    process.stdout.write(C.brightWhite + inputBuf + C.reset);
    const col = PROMPT_COL + cursorPos + 1;
    process.stdout.write("\x1B[" + H + ";" + col + "H");
    process.stdout.write("\x1B[?25h");
  }
  function paintCmd(line) {
    const parts = String(line).split(/\s+/);
    if (!parts.length) return line;
    const cmd = parts[0];
    const cmdColors = {
      install: C.cyan,
      i: C.cyan,
      list: C.blue,
      ls: C.blue,
      update: C.brightYellow,
      get: C.cyan,
      search: C.blue,
      download: C.cyan,
      version: C.brightYellow,
      v: C.brightYellow,
      task: C.brightYellow,
      help: C.brightWhite,
      exit: C.brightWhite,
      quit: C.brightWhite,
      remove: C.red,
      uninstall: C.red,
      rm: C.red
    };
    const c = cmdColors[cmd] || C.brightWhite;
    let out = C.bold + c + cmd + C.reset;
    for (let i = 1; i < parts.length; i++) {
      const a = parts[i];
      if (a.startsWith("-")) {
        out += " " + C.gray + a + C.reset;
      } else {
        out += " " + C.brightWhite + a + C.reset;
      }
    }
    return out;
  }
  var HOTKEY_DEFS = {
    "ctrl+x": { type: "byte", value: 24 },
    "ctrl+q": { type: "byte", value: 17 },
    "ctrl+b": { type: "byte", value: 2 },
    "ctrl+alt+c": { type: "combo", mods: [6, 7], keys: [99, 67] },
    "ctrl+alt+x": { type: "combo", mods: [6, 7], keys: [120, 88] },
    "ctrl+shift+x": { type: "combo", mods: [5, 7], keys: [120, 88] },
    "ctrl+shift+c": { type: "combo", mods: [5, 7], keys: [99, 67] }
  };
  function getHotkey() {
    let raw = "";
    try {
      raw = config.get("hotkey") || "";
    } catch (_) {
    }
    return String(raw).toLowerCase().trim() || "ctrl+x";
  }
  function matchHotkey(str, i, key) {
    const def = HOTKEY_DEFS[key];
    if (!def) return -1;
    if (def.type === "byte") {
      if (str.charCodeAt(i) === def.value) return 1;
      return -1;
    }
    if (str[i] !== "\x1B" || str[i + 1] !== "[") return -1;
    const rest = str.slice(i + 2, i + 30);
    let km = rest.match(/^(\d+);(\d+)u/);
    if (km) {
      const k = parseInt(km[1], 10), m = parseInt(km[2], 10);
      if (def.keys.indexOf(k) !== -1 && def.mods.indexOf(m) !== -1) return 2 + km[0].length;
    }
    let xm = rest.match(/^27;(\d+);(\d+)~/);
    if (xm) {
      const m = parseInt(xm[1], 10), k = parseInt(xm[2], 10);
      if (def.mods.indexOf(m) !== -1 && def.keys.indexOf(k) !== -1) return 2 + xm[0].length;
    }
    return -1;
  }
  function insertStr(s) {
    inputBuf = inputBuf.slice(0, cursorPos) + s + inputBuf.slice(cursorPos);
    cursorPos += s.length;
  }
  function backspace() {
    if (cursorPos > 0) {
      const before = Array.from(inputBuf.slice(0, cursorPos));
      const after = inputBuf.slice(cursorPos);
      before.pop();
      const b = before.join("");
      inputBuf = b + after;
      cursorPos = b.length;
    }
  }
  function deleteChar() {
    if (cursorPos < inputBuf.length) {
      const before = inputBuf.slice(0, cursorPos);
      const after = Array.from(inputBuf.slice(cursorPos));
      after.shift();
      inputBuf = before + after.join("");
    }
  }
  function move(d) {
    cursorPos = Math.max(0, Math.min(inputBuf.length, cursorPos + d));
  }
  function histUp() {
    if (!history.length) return;
    if (historyIdx < history.length - 1) {
      historyIdx++;
      inputBuf = history[history.length - 1 - historyIdx];
      cursorPos = inputBuf.length;
    }
  }
  function histDown() {
    if (historyIdx <= 0) {
      historyIdx = -1;
      inputBuf = "";
      cursorPos = 0;
      return;
    }
    historyIdx--;
    inputBuf = history[history.length - 1 - historyIdx];
    cursorPos = inputBuf.length;
  }
  function killAllTasks() {
    if (tasks.count() === 0) return 0;
    return tasks.abortAll().length;
  }
  async function handleCommand(cmd) {
    let cmds;
    if (cmd[0] === "{" && cmd[cmd.length - 1] === "}") {
      cmds = cmd.slice(1, -1).split(";").map(function(s) {
        return s.trim();
      }).filter(Boolean);
    } else {
      cmds = [cmd];
    }
    for (const c of cmds) {
      try {
        const argv = c.split(/\s+/);
        if (argv[0] === "ipm") argv.shift();
        await dispatch(argv);
      } catch (e) {
        scrollOutput(C.red + "x" + C.reset + " " + (e && e.message || String(e)));
      }
    }
  }
  function attachInput() {
    process.stdin.setEncoding("utf8");
    if (process.stdin.isTTY) {
      try {
        process.stdin.setRawMode(true);
      } catch (_) {
      }
    }
    process.stdin.resume();
    stdinHandler = function(data) {
      const str = String(data);
      const hotkey = getHotkey();
      let i = 0;
      while (i < str.length) {
        const code = str.charCodeAt(i);
        if (code === 27) {
          const hkLen = matchHotkey(str, i, hotkey);
          if (hkLen > 0) {
            const n = killAllTasks();
            scrollOutput(C.brightYellow + "\u2328 " + hotkey.toUpperCase() + C.reset + (n > 0 ? "  " + C.green + "\u4E2D\u65AD " + n + " \u4E2A\u4EFB\u52A1" + C.reset : "  " + C.gray + "\u65E0\u8FD0\u884C\u4E2D\u7684\u4EFB\u52A1" + C.reset));
            i += hkLen;
            continue;
          }
          if (str[i + 1] === "[") {
            const k = str[i + 2];
            if (k === "A") {
              histUp();
              i += 3;
              continue;
            }
            if (k === "B") {
              histDown();
              i += 3;
              continue;
            }
            if (k === "C") {
              move(1);
              i += 3;
              continue;
            }
            if (k === "D") {
              move(-1);
              i += 3;
              continue;
            }
            if (k === "H") {
              cursorPos = 0;
              i += 3;
              continue;
            }
            if (k === "F") {
              cursorPos = inputBuf.length;
              i += 3;
              continue;
            }
            if (k === "3" && str[i + 3] === "~") {
              deleteChar();
              i += 4;
              continue;
            }
            i += 3;
            continue;
          }
          i++;
          continue;
        }
        if (code === 13 || code === 10) {
          i++;
          const cmd = inputBuf.trim();
          inputBuf = "";
          cursorPos = 0;
          if (!cmd) {
            drawBottom();
            continue;
          }
          history.push(cmd);
          if (history.length > MAX_HISTORY) history.shift();
          historyIdx = -1;
          setImmediate(function() {
            try {
              const model = requireModule("src/model.js");
              const m = model.get();
              const n = m.trainOnString(cmd, 0.03);
              if (m.step % 5 === 0) m.save();
            } catch (_) {
            }
          });
          scrollOutput(C.brightCyan + PROMPT + C.reset + paintCmd(cmd));
          if (cmd === "exit" || cmd === "quit") {
            exiting2 = true;
            try {
              const H = process.stdout.rows || 24;
              process.stdout.write("\x1B[r");
              process.stdout.write("\x1B[" + (H - 1) + ";1H");
              process.stdout.write("\x1B[J");
              process.stdout.write("\x1B[?25h");
            } catch (_) {
            }
            if (global.__ipm_exitNow) global.__ipm_exitNow(0);
            return;
          }
          handleCommand(cmd).catch(function(e) {
            scrollOutput(C.red + "x" + C.reset + " " + (e && e.message || String(e)));
          });
          drawBottom();
          continue;
        }
        if (code === 9) {
          i++;
          try {
            const parts = inputBuf.split(/\s+/);
            const partial = parts[parts.length - 1] || "";
            if (parts.length === 1) {
              const cmds = [
                "install",
                "list",
                "search",
                "get",
                "update",
                "download",
                "uninstall",
                "version",
                "web",
                "lang",
                "set",
                "task",
                "help",
                "exit",
                "package",
                "login",
                "logout",
                "release"
              ];
              const hits = cmds.filter(function(c) {
                return c.indexOf(partial) === 0;
              });
              if (hits.length === 1 && partial.length > 0) {
                insertStr(hits[0].slice(partial.length));
                continue;
              }
            }
            if (parts.length >= 2 && partial.length > 0) {
              const sources = requireModule("src/sources.js");
              const pkgs = sources.listPackages();
              const hits = pkgs.filter(function(p) {
                return p.name.toLowerCase().indexOf(partial.toLowerCase()) === 0;
              });
              if (hits.length === 1) {
                insertStr(hits[0].name.slice(partial.length));
                continue;
              }
              if (hits.length > 1) {
                let common = hits[0].name;
                for (let k = 1; k < hits.length; k++) {
                  let j = 0;
                  while (j < common.length && j < hits[k].name.length && common[j].toLowerCase() === hits[k].name[j].toLowerCase()) j++;
                  common = common.slice(0, j);
                }
                if (common.length > partial.length) {
                  insertStr(common.slice(partial.length));
                  continue;
                }
              }
            }
            const model = requireModule("src/model.js");
            const added = model.complete(inputBuf);
            if (added) insertStr(added);
          } catch (_) {
          }
          continue;
        }
        if (code === 127 || code === 8) {
          i++;
          backspace();
          continue;
        }
        if (code < 32) {
          const hk = HOTKEY_DEFS[hotkey];
          if (hk && hk.type === "byte" && code === hk.value) {
            const n = killAllTasks();
            scrollOutput(C.brightYellow + "\u2328 " + hotkey.toUpperCase() + C.reset + (n > 0 ? "  " + C.green + "\u4E2D\u65AD " + n + " \u4E2A\u4EFB\u52A1" + C.reset : "  " + C.gray + "\u65E0\u8FD0\u884C\u4E2D\u7684\u4EFB\u52A1" + C.reset));
            i++;
            continue;
          }
          i++;
          if (code === 3) {
            if (inputBuf.length > 0) {
              inputBuf = "";
              cursorPos = 0;
              scrollOutput(C.gray + "^C  \u5DF2\u6E05\u7A7A\u8F93\u5165\uFF0C\u4E0B\u8F7D\u7EE7\u7EED" + C.reset);
            } else {
              scrollOutput(C.gray + "^C  (" + hotkey.toUpperCase() + " \u4E2D\u65AD\u4EFB\u52A1)" + C.reset);
            }
          } else if (code === 4) {
            if (inputBuf.length === 0) scrollOutput(C.gray + "^D" + C.reset);
            else deleteChar();
          } else if (code === 21) {
            inputBuf = "";
            cursorPos = 0;
          } else if (code === 23) {
            const b = inputBuf.slice(0, cursorPos);
            const a = inputBuf.slice(cursorPos);
            const t = b.replace(/\S+\s*$/, "");
            inputBuf = t + a;
            cursorPos = t.length;
          } else if (code === 1) cursorPos = 0;
          else if (code === 5) cursorPos = inputBuf.length;
          else if (code === 11) inputBuf = inputBuf.slice(0, cursorPos);
          else if (code === 12) {
            process.stdout.write("\x1B[2J");
            setupScrollRegion();
          }
          continue;
        }
        const cp = str.codePointAt(i);
        const len = cp > 65535 ? 2 : 1;
        insertStr(str.slice(i, i + len));
        i += len;
      }
      drawBottom();
    };
    process.stdin.on("data", stdinHandler);
  }
  function run() {
    return new Promise(function(resolve) {
      origLog = console.log;
      origErr = console.error;
      origWarn = console.warn;
      global.__ipm_shell = true;
      function wrap() {
        const text = Array.from(arguments).map(function(a) {
          return typeof a === "string" ? a : String(a);
        }).join(" ");
        scrollOutput(text);
      }
      console.log = wrap;
      console.error = wrap;
      console.warn = wrap;
      const _ver = versionLib.getPkgVersion();
      scrollOutput("");
      scrollOutput(
        C.brightCyan + "  \u258D " + C.reset + C.bold + C.brightWhite + "InfinityPackageManager" + C.reset + "  " + C.brightGreen + "v" + _ver + C.reset
      );
      scrollOutput(
        C.brightCyan + "  \u258D " + C.reset + C.brightYellow + i18n.current() + C.reset + C.dim + "  \xB7  " + C.reset + C.brightBlue + "help" + C.reset + C.dim + " \u67E5\u770B\u5E2E\u52A9" + C.reset
      );
      scrollOutput("");
      const hk = getHotkey().toUpperCase();
      scrollOutput(C.dim + "  " + C.brightYellow + "Ctrl+C" + C.reset + C.dim + " \u6E05\u7A7A\u8F93\u5165 \xB7 " + C.reset + C.brightYellow + hk + C.reset + C.dim + " \u4E2D\u65AD\u4EFB\u52A1 \xB7 " + C.reset + C.brightYellow + "Tab" + C.reset + C.dim + " \u8865\u5168" + C.reset);
      scrollOutput("");
      setupScrollRegion();
      attachInput();
      drawBottom();
      let lastTaskCount = 0;
      tickTimer = setInterval(function() {
        if (exiting2) return;
        const n = tasks.count();
        if (n > 0) {
          drawBottom();
        } else if (lastTaskCount > 0) {
          drawBottom();
        }
        lastTaskCount = n;
      }, 300);
      process.stdout.on("resize", function() {
        setupScrollRegion();
        drawBottom();
      });
      global.__ipm_addHistory = function(cmd) {
        if (!cmd) return;
        const s = String(cmd).trim();
        if (!s) return;
        history.push(s);
        if (history.length > MAX_HISTORY) history.shift();
        historyIdx = -1;
      };
      global.__ipm_cleanup = function() {
        if (tickTimer) clearInterval(tickTimer);
        if (stdinHandler) {
          try {
            process.stdin.removeListener("data", stdinHandler);
          } catch (_) {
          }
          stdinHandler = null;
        }
        try {
          process.stdin.setRawMode(false);
        } catch (_) {
        }
        try {
          process.stdin.pause();
        } catch (_) {
        }
        try {
          const H = process.stdout.rows || 24;
          process.stdout.write("\x1B[r");
          process.stdout.write("\x1B[" + (H - 1) + ";1H");
          process.stdout.write("\x1B[J");
          process.stdout.write("\x1B[?25h\x1B[0m");
        } catch (_) {
        }
        console.log = origLog;
        console.error = origErr;
        console.warn = origWarn;
        global.__ipm_shell = false;
        resolve();
      };
    });
  }
  module2.exports = { run };
});
module.exports = runtime.requireModule("src/shell.js");
