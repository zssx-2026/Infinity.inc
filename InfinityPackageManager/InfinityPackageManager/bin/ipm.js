#!/usr/bin/env node
/* bin/ipm.js - expanded from InfinityPackageManager/InfinityPackageManager/bundle.js.
 * Regenerate with: node work/ipm-expand.mjs
 */
"use strict";
var runtime = require("../src/_bundle-runtime.js");
var requireModule = runtime.requireModule;
var path = require("path");
var proc = requireModule("src/process.js");
proc.register();
["SIGINT", "SIGTERM", "SIGHUP", "SIGBREAK", "SIGQUIT"].forEach(function(s) {
  try {
    process.on(s, function() {
    });
  } catch (_) {
  }
});
var exiting = false;
global.__ipm_exitNow = function(c) {
  if (exiting) return;
  exiting = true;
  try {
    proc.unregister();
  } catch (_) {
  }
  process.exit(typeof c === "number" ? c : 0);
};
process.on("exit", function() {
  try {
    proc.unregister();
  } catch (_) {
  }
});
function parseArgs() {
  const isNodeExe = /(^|[\\/])node(\.exe)?$/i.test(process.execPath);
  if (isNodeExe) return process.argv.slice(2);
  let args2 = process.argv.slice(1);
  const execBase = path.basename(process.execPath).toLowerCase();
  while (args2.length > 0) {
    const a = String(args2[0]);
    if (!a) break;
    const base = path.basename(a).toLowerCase();
    if (base === execBase) {
      args2.shift();
      continue;
    }
    break;
  }
  return args2;
}
var args = parseArgs();
if (process.env.IPM_DEBUG) {
  console.error("[ipm-debug] execPath=" + process.execPath);
  console.error("[ipm-debug] argv=" + JSON.stringify(process.argv));
  console.error("[ipm-debug] args=" + JSON.stringify(args));
}
/*
 * Infinity.Inc - one build, several executables.
 *
 * The shipped names are
 *   ipm_cli  ipm_tui  ipm_gui  ipm_launcher      (user)
 *   ipmx_cli ipmx_tui ipmx_gui ipmx_launcher     (administrator)
 * and the name the program was started under decides what it does. That is
 * why the binaries are identical and only the file name carries meaning.
 */
var MODE_PREFIX = { ipm: false, ipmx: true };
var MODE_LIST = ["cli", "tui", "gui", "launcher"];
function detectMode() {
  /* Same reason as detectRoot(): in layout mode execPath is node.exe. */
  const base = (process.env.INFINITY_EXE_NAME || path.basename(process.execPath))
    .replace(/\.exe$/i, "").toLowerCase();
  const i = base.indexOf("_");
  if (i < 0) return { mode: null, admin: false, prefix: null };
  const pre = base.slice(0, i);
  const mode = base.slice(i + 1);
  if (!Object.prototype.hasOwnProperty.call(MODE_PREFIX, pre)) return { mode: null, admin: false, prefix: null };
  if (MODE_LIST.indexOf(mode) < 0) return { mode: null, admin: false, prefix: null };
  return { mode, admin: MODE_PREFIX[pre], prefix: pre };
}
function openBrowser(url) {
  try {
    const cp = require("child_process");
    if (process.platform === "win32") cp.execFile("cmd", ["/c", "start", "", url], { windowsHide: true });
    else if (process.platform === "darwin") cp.execFile("open", [url]);
    else cp.execFile("xdg-open", [url]);
  } catch (_) {
  }
}
function runLauncher() {
  const readline = require("readline");
  const cp = require("child_process");
  const dir = path.dirname(process.execPath);
  /* Layout mode: execPath is the shared node.exe, so it cannot name the
   * face that was launched. The launcher exports the real name; the
   * directory is still the right one either way, because every launcher
   * sits next to the runtime. Without this the admin twin (ipmx_launcher)
   * would advertise itself as the plain user launcher. */
  const base = (process.env.INFINITY_EXE_NAME || path.basename(process.execPath)).replace(/\.exe$/i, "");
  const cut = base.indexOf("_");
  const pre = cut < 0 ? "ipm" : base.slice(0, cut);
  const ext = process.platform === "win32" ? ".exe" : "";
  const items = [
    { k: "1", label: "CLI       - \u547D\u4EE4\u884C", file: pre + "_cli" + ext },
    { k: "2", label: "TUI       - \u7EC8\u7AEF\u754C\u9762", file: pre + "_tui" + ext },
    { k: "3", label: "GUI       - \u56FE\u5F62\u754C\u9762", file: pre + "_gui" + ext }
  ];
  process.stdout.write("InfinityPackageManager [" + (pre.indexOf("x") >= 0 ? "\u7BA1\u7406\u5458" : "\u7528\u6237") + "]\n\n");
  for (const it of items) process.stdout.write("  " + it.k + ") " + it.label + "\n");
  process.stdout.write("\n  q) \u9000\u51FA\n\n");
  const rl = readline.createInterface({ input: process.stdin, output: process.stdout });
  return new Promise(function (resolve) {
    rl.question("> ", function (ans) {
      rl.close();
      const a = String(ans || "").trim().toLowerCase();
      if (a === "q" || a === "") { resolve(); return; }
      const it = items.find(function (x) { return x.k === a; });
      if (!it) { resolve(); return; }
      const target = path.join(dir, it.file);
      if (!fs.existsSync(target)) {
        process.stdout.write("\u7F3A\u5C11\u7A0B\u5E8F: " + target + "\n");
        resolve();
        return;
      }
      try {
        cp.spawn(target, [], { detached: true, stdio: "inherit" }).unref();
      } catch (e) {
        process.stdout.write(String(e && e.message ? e.message : e) + "\n");
      }
      resolve();
    });
  });
}
var fs = require("fs");
async function main() {
  /* --serve-ui is what the Electron shell asks for: the interface server and
   * nothing else, whatever the executable is called. */
  if (args.length && String(args[0]).toLowerCase() === "--serve-ui") {
    const web = requireModule("src/web.js");
    const s = await web.start({});
    if (!s || !s.ok) {
      console.error("cannot start the UI: " + ((s && (s.error || s.message)) || "unknown"));
      global.__ipm_exitNow(1);
      return;
    }
    console.log("InfinityPackageManager UI  http://localhost:" + s.port + "/");
    return;
  }
  const M = detectMode();
  if (M.admin) process.env.IPM_ADMIN = "1";
  if (M.mode === "launcher") {
    await runLauncher();
    global.__ipm_exitNow(0);
    return;
  }
  if (M.mode === "gui") {
    const web = requireModule("src/web.js");
    const s = await web.start({});
    if (!s || !s.ok) {
      console.error("cannot start the local UI: " + ((s && (s.error || s.message)) || "unknown"));
      global.__ipm_exitNow(1);
      return;
    }
    const url = "http://localhost:" + s.port + "/";
    console.log("InfinityPackageManager UI  " + url);
    openBrowser(url);
    return;
  }
  if (M.mode === "tui") {
    await requireModule("src/shell.js").run();
    global.__ipm_exitNow(0);
    return;
  }
  if (M.mode === "cli") {
    await requireModule("src/cli.js").dispatch(args);
    if (global.__ipm_keepAlive) return;
    global.__ipm_exitNow(0);
    return;
  }
  if (args.length === 0) {
    await requireModule("src/shell.js").run();
    global.__ipm_exitNow(0);
    return;
  }
  await requireModule("src/cli.js").dispatch(args);
  if (global.__ipm_keepAlive) return;
  global.__ipm_exitNow(0);
}
main().catch(function(e) {
  const RED = "\x1B[31m";
  const RST = "\x1B[0m";
  const msg = e && e.message ? e.message : String(e);
  console.error(RED + "x" + RST + " " + msg);
  if (global.__ipm_keepAlive) return;
  global.__ipm_exitNow(1);
});

