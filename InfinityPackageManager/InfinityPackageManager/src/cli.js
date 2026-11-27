/* src/cli.js - expanded from InfinityPackageManager/InfinityPackageManager/bundle.js.
 * Regenerate with: node work/ipm-expand.mjs
 */
"use strict";
var runtime = require("./_bundle-runtime.js");
var requireModule = runtime.requireModule;
runtime.define("src/cli.js", function (exports2, module2) {
  "use strict";
  var path2 = require("path");
  var fs = require("fs");
  var config = requireModule("src/config.js");
  var platform = requireModule("src/platform.js");
  var registry = requireModule("src/registry.js");
  var sources = requireModule("src/sources.js");
  var installer = requireModule("src/installer.js");
  var downloader = requireModule("src/downloader.js");
  var pak = requireModule("src/pak.js");
  var proc2 = requireModule("src/process.js");
  var tasks = requireModule("src/tasks.js");
  var i18n = requireModule("src/i18n.js");
  var versionLib = requireModule("src/version.js");
  var { log, color, rmrf, clearScreen, formatBytes, link } = requireModule("src/utils.js");
  function typeBadge(type) {
    if (type === "setup") return color.brightMagenta("[setup]");
    if (type === "port") return color.brightGreen("[port]");
    return color.dim("[" + (type || "?") + "]");
  }
  var PC = {
    reset: "\x1B[0m",
    red: "\x1B[31m",
    cyan: "\x1B[36m",
    blue: "\x1B[34m",
    brightYellow: "\x1B[93m",
    white: "\x1B[97m",
    gray: "\x1B[90m",
    bold: "\x1B[1m"
  };
  function paintCmd(kind, text) {
    const map = {
      error: PC.red,
      download: PC.cyan,
      list: PC.blue,
      update: PC.brightYellow,
      arg: PC.white
    };
    const color2 = map[kind] || PC.white;
    return color2 + text + PC.reset;
  }
  function highlightCmd(line) {
    const parts = String(line).split(/\s+/);
    if (!parts.length) return line;
    const cmd = parts[0];
    const cmdColors = {
      install: PC.cyan,
      i: PC.cyan,
      list: PC.blue,
      ls: PC.blue,
      update: PC.brightYellow,
      get: PC.cyan,
      search: PC.blue,
      download: PC.cyan,
      version: PC.brightYellow,
      v: PC.brightYellow,
      task: PC.brightYellow,
      help: PC.white,
      exit: PC.white,
      remove: PC.red,
      uninstall: PC.red,
      rm: PC.red
    };
    const c = cmdColors[cmd] || PC.white;
    let out = PC.bold + c + cmd + PC.reset;
    for (let i = 1; i < parts.length; i++) {
      const a = parts[i];
      if (a.startsWith("-")) {
        out += " " + PC.gray + a + PC.reset;
      } else {
        out += " " + PC.white + a + PC.reset;
      }
    }
    return out;
  }
  function buildHelpText() {
    const t = i18n.t;
    return [
      t("helpTitle"),
      t("helpPlatform") + ": " + platform.platform + "/" + platform.arch,
      "",
      t("helpUsage") + ":",
      "  ipm cli                              " + t("helpCmdCli"),
      "  ipm list                             " + t("helpCmdList"),
      "  ipm list install                     " + t("helpCmdListInstall"),
      "  ipm search <keyword> [opts]          " + t("helpCmdSearch"),
      "  ipm get                              " + t("helpCmdGet"),
      "  ipm install <name> [version] [path]  " + t("helpCmdInstall"),
      "      \u4FBF\u643A\u7248\u53EF\u6307\u5B9A\u5B89\u88C5\u8DEF\u5F84              " + t("helpInstallPath"),
      "      -q / -k / --no-run / -d <dir>    install options",
      "  ipm package update [name]            " + t("helpCmdPackageUpdate"),
      "      --check                          " + t("helpUpdateCheck"),
      "  ipm update [--check]                 " + t("helpCmdUpdate"),
      "  ipm version [name]                   " + t("helpCmdVersion"),
      "  ipm plugin path                    " + t("helpCmdPluginPath"),
      "  ipm plugin search [kw]              " + t("helpCmdPluginSearch"),
      "  ipm plugin add <name1,name2,...>    " + t("helpCmdPluginAdd"),
      "  ipm plugin del <name1,name2,...>    " + t("helpCmdPluginDel"),
      "  ipm plugin update [names]           " + t("helpCmdPluginUpdate"),
      "  ipm plugin pack <zip> <name> <ver>  " + t("helpCmdPluginPack"),
      "  ipm plugin list                     " + t("helpCmdPluginList"),
      "  ipm task list                        " + t("helpCmdTaskList"),
      "  ipm task stop <id|all>               " + t("helpCmdTaskStop"),
      "  ipm web [start|stop|status]          " + t("helpCmdWeb"),
      "      -p <port>                        " + t("helpWebPort"),
      "      --fg                             \u524D\u53F0\u8FD0\u884C\uFF08\u9ED8\u8BA4\u540E\u53F0\uFF09",
      "  ipm login                            " + t("helpCmdLogin"),
      "  ipm logout                           " + t("helpCmdLogout"),
      "  ipm release type= name= tag= mainurl= assets= namefile= readme=" + t("helpCmdRelease"),
      "  ipm download <name>[@file]           " + t("helpCmdDownload"),
      "  ipm uninstall <name>                 " + t("helpCmdUninstall"),
      "  ipm repair <name> | repair *all     " + (t("helpCmdRepair") !== "helpCmdRepair" ? t("helpCmdRepair") : "\u4FEE\u590D\u5FEB\u6377\u65B9\u5F0F"),
      "  ipm add <name> <url>                 " + t("helpCmdAdd"),
      "  ipm redadd <name> <path>             " + t("helpCmdRedadd"),
      "  ipm redel <name>                     " + t("helpCmdRedel"),
      "  ipm pak list|add|del                 " + t("helpCmdPakList"),
      "  ipm temp clear                       " + t("helpCmdTempClear"),
      "  ipm set <name> [value]               " + t("helpCmdSet"),
      "  ipm set list                         " + t("helpCmdSetList"),
      "  ipm lang [list|get|set]              " + t("helpCmdLang"),
      "  ipm clear                            " + t("helpCmdClear"),
      "  ipm exit                             " + t("helpCmdExit"),
      "  ipm help                             " + t("helpCmdHelp"),
      "",
      t("helpShellHeader") + ":",
      "  {}                                   \u591A\u884C\u547D\u4EE4\uFF0C\u4F8B: { list; install FreeArc }",
      "  exit / quit                          \u9000\u51FA"
    ].join("\n");
  }
  function unknownCommand(cmd) {
    console.log(
      i18n.t("unknownCommand") + color.red('"' + cmd + '"') + color.yellow(i18n.t("inputIpmHelp"))
    );
  }
  var NO_VALUE_FLAGS = ["q", "k", "a", "na", "av", "hash"];
  var MULTI_VALUE_FLAGS = ["i", "ni", "v", "nv"];
  var SINGLE_VALUE_FLAGS = ["p", "n", "f", "d", "t", "port"];
  function parseArgs2(argv) {
    const args2 = { _: [], flags: {}, multi: {} };
    for (let i = 0; i < argv.length; i++) {
      const a = argv[i];
      if (a === "--force") {
        args2.flags.force = true;
        continue;
      }
      if (a === "--no-run") {
        args2.flags["no-run"] = true;
        continue;
      }
      if (a === "--check") {
        args2.flags.check = true;
        continue;
      }
      if (a === "--daemon") {
        args2.flags.daemon = true;
        continue;
      }
      if (a === "--fg" || a === "--foreground") {
        args2.flags.fg = true;
        continue;
      }
      if (a.length >= 3 && a[0] === "-" && a[1] !== "-" && a.indexOf("=") !== -1) {
        const eq = a.indexOf("=");
        const key = a.slice(1, eq);
        const value = a.slice(eq + 1);
        if (SINGLE_VALUE_FLAGS.indexOf(key) !== -1) {
          args2.flags[key] = value;
          continue;
        }
      }
      if (a.length >= 2 && a[0] === "-" && a[1] !== "-") {
        const key = a.slice(1);
        if (NO_VALUE_FLAGS.indexOf(key) !== -1) {
          args2.flags[key] = true;
          continue;
        }
        if (MULTI_VALUE_FLAGS.indexOf(key) !== -1) {
          const next = argv[i + 1];
          if (next !== void 0 && !(next[0] === "-" && next.length > 1)) {
            i++;
            if (!args2.multi[key]) args2.multi[key] = [];
            for (const v of next.split(",")) {
              const tt = v.trim();
              if (tt) args2.multi[key].push(tt);
            }
          }
          continue;
        }
        if (SINGLE_VALUE_FLAGS.indexOf(key) !== -1) {
          const next = argv[i + 1];
          if (next !== void 0 && !(next[0] === "-" && next.length > 1)) {
            args2.flags[key] = next;
            i++;
          } else args2.flags[key] = true;
          continue;
        }
      }
      if (a.length > 2 && a.slice(0, 2) === "--") {
        const key = a.slice(2);
        const eq = key.indexOf("=");
        if (eq !== -1) args2.flags[key.slice(0, eq)] = key.slice(eq + 1);
        else {
          const next = argv[i + 1];
          if (next !== void 0 && !(next[0] === "-" && next.length > 1)) {
            args2.flags[key] = next;
            i++;
          } else args2.flags[key] = true;
        }
        continue;
      }
      args2._.push(a);
    }
    return args2;
  }
  var KNOWN_COMMANDS = [
    "cli",
    "list",
    "get",
    "search",
    "add",
    "install",
    "i",
    "download",
    "uninstall",
    "remove",
    "rm",
    "redadd",
    "redel",
    "temp",
    "set",
    "lang",
    "pak",
    "clear",
    "cls",
    "update",
    "package",
    "version",
    "v",
    "web",
    "task",
    "plugin",
    "login",
    "signup",
    "logout",
    "release",
    "repair",
    "exit",
    "quit",
    "help"
  ];
  async function dispatch(argv) {
    const args2 = parseArgs2(argv);
    if (!args2._.length) {
      console.log(buildHelpText());
      return;
    }
    const cmd = args2._[0];
    const sub = args2._[1];
    if (KNOWN_COMMANDS.indexOf(cmd) === -1) {
      unknownCommand(cmd);
      return;
    }
    switch (cmd) {
      case "cli":
        return requireModule("src/shell.js").run();
      case "list":
        if (sub === "install" || sub === "installed") return listInstalled();
        return listAvailable();
      case "search":
        return searchPackages(args2);
      case "get":
        return getFromGithub();
      case "add":
        return installer.addPackage(args2._[1], args2._[2], args2.flags);
      case "install":
      case "i":
        return runInstall(args2);
      case "download":
        return runDownload(args2);
      case "uninstall":
      case "remove":
      case "rm":
        return installer.uninstall(args2._[1]);
      case "redadd":
        return installer.registerDisk(args2._[1], args2._[2]);
      case "redel":
        return installer.unregister(args2._[1]);
      case "pak":
        return pakCommand(args2._.slice(1), args2.flags);
      case "model":
        return modelCommand(args2._.slice(1));
      case "plugin":
        return pluginCommand(args2._.slice(1), args2.flags);
      case "task":
        return taskCommand(args2._.slice(1));
      case "login":
        return requireModule("src/login.js").login();
      case "logout": {
        const auth = requireModule("src/auth.js");
        const r = auth.logout();
        log[r ? "success" : "warn"](r ? i18n.t("logoutOK") : i18n.t("logoutNone"));
        return;
      }
      case "release":
        return requireModule("src/release.js").run(args2._.slice(1));
      case "repair":
        return repairCommand(args2._.slice(1));
      case "temp":
        if (sub === "clear") return clearTemp();
        log.error(i18n.t("tempUsage"));
        return;
      case "set":
        return settings(args2._.slice(1));
      case "lang":
        return lang(args2._.slice(1));
      case "web":
        return webCommand(args2._.slice(1), args2.flags);
      case "clear":
      case "cls":
        clearScreen();
        return;
      case "package":
        if (sub === "update") {
          return packageUpdate(args2._.slice(2), args2.flags);
        }
        log.error("\u7528\u6CD5: ipm package update [name] [--check]");
        return;
      case "update":
        return selfUpdate(args2);
      case "version":
      case "v":
        return versionCommand(args2._.slice(1));
      case "exit":
      case "quit":
        return proc2.exitAll(0);
      case "help":
        console.log(buildHelpText());
        return;
    }
  }
  async function selfUpdate(args2) {
    return requireModule("src/self-update.js").updateSelf(args2.flags);
  }
  async function packageUpdate(rest, flags) {
    const name = rest[0] || null;
    log.step(i18n.t("updateFetching"));
    try {
      const { fetchAll } = requireModule("src/update-lib.js");
      await fetchAll({});
    } catch (err) {
      log.error(i18n.t("fetchPkgsFail") + ": " + err.message);
      return;
    }
    if (flags.check) return updateCheck(name);
    flags.q = true;
    log.step(i18n.t("updateStart"));
    const n = await installer.updatePackage(name, flags);
    if (n === 0) log.success(i18n.t("updateAlreadyLatest"));
    else log.success(i18n.t("updateDone") + "  " + n + " " + i18n.t("updateUpdated"));
  }
  async function updateCheck(name) {
    const inst = registry.list();
    const targets = name ? inst.filter(function(p) {
      return p.name === name;
    }) : inst;
    if (!targets.length) {
      log.info(i18n.t("noInstalledPkgs"));
      return;
    }
    let count = 0;
    for (const t of targets) {
      const pkg = sources.find(t.name);
      if (!pkg || !pkg.latest) continue;
      if (versionLib.compareVer(pkg.latest.version, t.version) > 0) {
        console.log("  " + color.cyan(t.name) + "  v" + t.version + " -> v" + pkg.latest.version);
        count++;
      }
    }
    if (count === 0) log.success(i18n.t("updateAlreadyLatest"));
    else console.log("  " + i18n.t("updatePlan") + ": " + count);
  }
  async function webCommand(rest, flags) {
    const web = requireModule("src/web.js");
    const sub = rest[0] || "start";
    if (sub === "stop") {
      const r2 = await web.stop();
      if (r2.ok) log.success(i18n.t("webStopped") + " (PID " + r2.pid + ")");
      else log.warn(i18n.t("webNotRunning"));
      return;
    }
    if (sub === "status") {
      const s = web.status();
      if (s.running) {
        log.info(i18n.t("webRunning") + "  " + i18n.t("webPortLabel") + " " + s.port + "  PID " + s.pid);
        console.log("  " + color.cyan("http://localhost:" + s.port + "/"));
      } else {
        log.info(i18n.t("webNotRunning"));
      }
      return;
    }
    const port = flags.p || flags.port || 7632;
    if (flags.daemon) {
      const r2 = await web.start({ port });
      if (r2.ok) {
        web.writePid({ pid: process.pid, port: r2.port, host: r2.host || "127.0.0.1" });
        global.__ipm_keepAlive = true;
      } else if (r2.error === "alreadyRunning") {
      }
      return;
    }
    if (flags.fg) {
      log.step(i18n.t("webStarting"));
      const r2 = await web.start({ port });
      if (r2.ok) {
        web.writePid({ pid: process.pid, port: r2.port, host: r2.host || "127.0.0.1" });
        log.success(i18n.t("webStarted") + "  " + i18n.t("webPortLabel") + " " + r2.port);
        console.log("  " + color.cyan("http://localhost:" + r2.port + "/"));
        console.log("  " + color.gray(i18n.t("webStopHint")));
      } else if (r2.error === "alreadyRunning") {
        log.warn(i18n.t("webAlreadyRunning") + " " + i18n.t("webPortLabel") + " " + r2.port);
      } else {
        log.error(i18n.t("webStartFailed") + ": " + (r2.message || r2.error));
      }
      return;
    }
    log.step(i18n.t("webStartingBg"));
    const r = await web.startBackground({ port });
    if (r.ok) {
      log.success(i18n.t("webStartedBg") + "  " + i18n.t("webPortLabel") + " " + r.port + "  PID " + r.pid);
      console.log("  " + color.cyan("http://localhost:" + r.port + "/"));
      console.log("  " + color.gray(i18n.t("webStopHint")));
    } else if (r.error === "alreadyRunning") {
      log.warn(i18n.t("webAlreadyRunning") + "  " + i18n.t("webPortLabel") + " " + r.port);
    } else if (r.error === "invalidPort") {
      log.error(i18n.t("webInvalidPort") + ": " + port);
    } else if (r.error === "timeout") {
      log.error(i18n.t("webStartFailed") + ": timeout");
      log.info("\u53EF\u80FD\u539F\u56E0\uFF1A");
      console.log("  1. \u7AEF\u53E3 " + port + " \u88AB\u5176\u5B83\u8FDB\u7A0B\u5360\u7528");
      console.log("     \u8FD0\u884C: netstat -ano | findstr :" + port);
      console.log("  2. \u4E0A\u6B21 Web \u8FDB\u7A0B\u6CA1\u9000\u5E72\u51C0");
      console.log("     \u8FD0\u884C: taskkill /F /IM ipm.exe");
      console.log("  3. \u67E5\u770B\u5B50\u8FDB\u7A0B\u65E5\u5FD7:");
      console.log('     type "%USERPROFILE%\\.ipm\\temp\\.ipm-web.log"');
    } else {
      log.error(i18n.t("webStartFailed") + ": " + (r.message || r.error));
    }
  }
  async function taskCommand(rest) {
    const sub = rest[0] || "list";
    if (sub === "list" || sub === "ls") {
      const list = tasks.list();
      if (!list.length) {
        log.info(i18n.t("taskListEmpty"));
        return;
      }
      console.log(i18n.t("taskHeader") + ":  (" + list.length + ")");
      for (const t of list) {
        const label = t.type === "download" ? i18n.t("taskDownload") : i18n.t("taskInstall");
        let line = "  #" + t.id + "  [" + label + "]  " + t.name;
        if (t.type === "download" && t.total > 0) {
          const pct = (t.bytes / t.total * 100).toFixed(1);
          line += "  " + pct + "%  " + formatBytes(t.bytes) + " / " + formatBytes(t.total);
        }
        console.log(line);
      }
      return;
    }
    if (sub === "stop" || sub === "kill") {
      const id = rest[1];
      if (!id || id === "all") {
        const killed = tasks.abortAll();
        log.success(i18n.t("taskStopAll") + "  (" + killed.length + ")");
        return;
      }
      const r = tasks.abort(id);
      if (!r.ok) {
        log.error(i18n.t("taskNotFound") + ": #" + id);
        return;
      }
      log.success(i18n.t("taskStopped") + ": #" + r.task.id + "  " + r.task.name);
      return;
    }
    log.error(i18n.t("taskUsage"));
  }
  function splitNames(raw) {
    return String(raw || "").split(",").map(function(s) {
      return s.trim();
    }).filter(Boolean);
  }
  function showInstallError(err) {
    const msg = err && err.message || String(err);
    log.error(msg);
    const sug = err && err.suggest || [];
    if (!sug.length) return;
    console.log("");
    console.log("  " + (i18n.t("suggestHeader") !== "suggestHeader" ? i18n.t("suggestHeader") : "\u4F60\u662F\u4E0D\u662F\u60F3\u88C5:"));
    const historyCmds = [];
    for (let i = 0; i < sug.length; i++) {
      const n = sug[i];
      const cmd = "install " + n;
      historyCmds.push(cmd);
      const num = color.gray("  " + (i + 1) + ") ");
      const nameText = link(n, "ipm " + cmd);
      console.log(num + nameText);
    }
    if (global.__ipm_addHistory) {
      for (const c of historyCmds) {
        try {
          global.__ipm_addHistory(c);
        } catch (_) {
        }
      }
      console.log("");
      console.log("  " + color.gray(i18n.t("suggestHint") !== "suggestHint" ? i18n.t("suggestHint") : "\u6309 \u2191 \u9009\u62E9\u547D\u4EE4\u6267\u884C"));
    }
  }
  async function runInstall(args2) {
    const raw = args2._[1];
    if (!raw) throw new Error(i18n.t("installUsage"));
    if (raw.indexOf("..") !== -1 || /^[\\/]/.test(raw)) {
      throw new Error("\u65E0\u6548\u7684\u5305\u540D: " + raw);
    }
    let version = null;
    let installPath = null;
    const a2 = args2._[2] || null;
    const a3 = args2._[3] || null;
    function isPathLike(s) {
      if (!s) return false;
      if (/[\\/]/.test(s)) return true;
      if (/^[A-Za-z]:/.test(s)) return true;
      if (s === "~" || s.indexOf("~/") === 0 || s.indexOf("~\\") === 0) return true;
      if (s === "." || s === ".." || s.indexOf("./") === 0 || s.indexOf(".\\") === 0) return true;
      return false;
    }
    if (a2) {
      if (isPathLike(a2)) {
        installPath = a2;
      } else {
        version = a2;
        if (a3) installPath = a3;
      }
    }
    if (args2.flags && args2.flags.d && !installPath) {
      installPath = String(args2.flags.d);
    }
    const names = splitNames(raw);
    if (names.length <= 1) {
      try {
        return await installer.install(names[0] || raw, version, installPath, args2.flags);
      } catch (err) {
        showInstallError(err);
        return;
      }
    }
    const total = names.length;
    console.log(i18n.t("installMultiple") + ":  " + total);
    console.log("");
    let okN = 0, failN = 0;
    for (let i = 0; i < total; i++) {
      const n = names[i];
      console.log(color.cyan("[" + (i + 1) + "/" + total + "] ") + color.bold(n));
      try {
        await installer.install(n, version, installPath, args2.flags);
        okN++;
      } catch (err) {
        failN++;
        showInstallError(err);
      }
      console.log("");
    }
    log.success(i18n.t("installBatchDone") + "  " + okN + " ok" + (failN ? " / " + failN + " fail" : ""));
  }
  async function runDownload(args2) {
    const raw = args2._[1];
    if (!raw) throw new Error(i18n.t("downloadUsage"));
    if (raw.indexOf("..") !== -1 || /^[\\/]/.test(raw)) {
      throw new Error("\u65E0\u6548\u7684\u5305\u540D: " + raw);
    }
    const version = args2._[2] || null;
    const names = splitNames(raw);
    if (names.length <= 1) {
      return downloader.download(names[0] || raw, version, args2.flags);
    }
    const total = names.length;
    console.log(i18n.t("downloadMultiple") + ":  " + total);
    console.log("");
    let okN = 0, failN = 0;
    for (let i = 0; i < total; i++) {
      const n = names[i];
      console.log(color.cyan("[" + (i + 1) + "/" + total + "] ") + color.bold(n));
      try {
        await downloader.download(n, version, args2.flags);
        okN++;
      } catch (err) {
        failN++;
        log.error(n + ": " + err.message);
      }
      console.log("");
    }
    log.success(i18n.t("downloadBatchDone") + "  " + okN + " ok" + (failN ? " / " + failN + " fail" : ""));
  }
  function listAvailable() {
    const pkgs = sources.listPackages();
    const st = sources.stats();
    if (!pkgs.length) {
      log.info(i18n.t("noAvailablePkgs"));
      log.info(i18n.t("runGetHint"));
      return;
    }
    console.log(i18n.t("availablePkgs") + ":  " + st.pkgCount + " " + i18n.t("unitPackages") + ", " + st.releaseCount + " " + i18n.t("unitReleases") + ", " + st.fileCount + " " + i18n.t("unitFiles"));
    console.log("");
    for (let i = 0; i < pkgs.length; i++) {
      const pkg = pkgs[i];
      const isLast = i === pkgs.length - 1;
      const branch = isLast ? "\u2514\u2500 " : "\u251C\u2500 ";
      const co = pkg.company && pkg.company !== "null" ? color.gray("  " + pkg.company) : "";
      console.log(branch + color.bold(color.brightCyan(pkg.name)) + "  " + typeBadge(pkg.type) + co);
      const vs = pkg.versions;
      const pad = isLast ? "   " : "\u2502  ";
      for (let j = 0; j < vs.length; j++) {
        const v = vs[j];
        const vLast = j === vs.length - 1;
        const vb = vLast ? "\u2514\u2500 " : "\u251C\u2500 ";
        const ver = color.brightYellow("v" + v.version);
        const fn = color.brightWhite(v.fileName);
        const size = v.size ? color.dim(" (" + formatBytes(v.size) + ")") : "";
        const tag = v === pkg.latest ? "  " + color.brightGreen("\u2605") : "";
        console.log(pad + vb + ver + "  " + fn + size + tag);
      }
    }
  }
  function listInstalled() {
    const pkgs = registry.list();
    if (!pkgs.length) {
      log.info(i18n.t("noInstalledPkgs"));
      return;
    }
    console.log(color.bold(color.brightCyan(i18n.t("installedPkgs") + ":")));
    for (const p of pkgs) {
      const ver = p.version ? color.brightYellow(" v" + p.version) : "";
      const type = p.type ? typeBadge(p.type) : "";
      const file = p.fileName ? color.dim(" (" + p.fileName + ")") : "";
      console.log("  " + color.bold(color.brightCyan(p.name)) + ver + "  " + type + file);
      if (p.path) console.log("    " + color.dim("\u21B3 " + p.path));
    }
  }
  function searchPackages(args2) {
    const all = sources.listPackages();
    const text = args2._.slice(1).join(" ");
    const lowerText = text.toLowerCase();
    const fullWord = Boolean(args2.flags.a);
    const companies = args2.multi.i || [];
    const exclCompanies = args2.multi.ni || [];
    const versions = args2.multi.v || [];
    const exclVersions = args2.multi.nv || [];
    const type = args2.flags.t || null;
    const allVersions = Boolean(args2.flags.av);
    const hits = [];
    for (const pkg of all) {
      if (type && pkg.type !== type) continue;
      if (companies.length) {
        let m = false;
        for (const c of companies) {
          if (pkg.company.toLowerCase().indexOf(c.toLowerCase()) !== -1) {
            m = true;
            break;
          }
        }
        if (!m) continue;
      }
      if (exclCompanies.length) {
        let ex = false;
        for (const c of exclCompanies) {
          if (pkg.company.toLowerCase() === c.toLowerCase()) {
            ex = true;
            break;
          }
        }
        if (ex) continue;
      }
      if (text) {
        const m = fullWord ? pkg.name.toLowerCase() === lowerText : pkg.name.toLowerCase().indexOf(lowerText) !== -1;
        if (!m) continue;
      }
      let mv = pkg.versions.slice();
      if (versions.length) mv = mv.filter(function(v) {
        return versions.indexOf(v.version) !== -1;
      });
      if (exclVersions.length) mv = mv.filter(function(v) {
        return exclVersions.indexOf(v.version) === -1;
      });
      if (!mv.length) continue;
      hits.push(Object.assign({}, pkg, {
        versions: allVersions ? mv : [mv[mv.length - 1]],
        latest: mv[mv.length - 1]
      }));
    }
    if (!hits.length) {
      log.info(i18n.t("noAvailablePkgs"));
      return;
    }
    const head = text ? i18n.t("searchHeader") + ' "' + text + '"' : i18n.t("filterHeader");
    console.log(head + ":  " + hits.length + " " + i18n.t("unitPackages"));
    for (const p of hits) {
      const co = p.company && p.company !== "null" ? color.gray("  company=" + p.company) : "";
      console.log("");
      console.log("  " + color.cyan(p.name) + "  " + typeBadge(p.type) + co);
      for (const v of p.versions) {
        const size = v.size ? color.gray(" (" + formatBytes(v.size) + ")") : "";
        console.log("      v" + v.version + "  " + v.fileName + size);
      }
    }
  }
  async function getFromGithub() {
    log.step(i18n.t("fetchingPkgs"));
    try {
      const { fetchAll } = requireModule("src/update-lib.js");
      const r = await fetchAll({});
      if (!r.releases.length) {
        log.warn(i18n.t("noReleasesGot"));
        return;
      }
      log.success(i18n.t("fetchPkgsOK") + " " + r.releases.length + " " + i18n.t("unitReleases"));
      try {
        const f = requireModule("src/applist.js").save();
        console.log(color.gray("  " + i18n.t("applistSaved") + ": " + f));
      } catch (_) {
      }
    } catch (err) {
      log.error(i18n.t("fetchPkgsFail") + ": " + err.message);
    }
  }
  async function versionCommand(rest) {
    if (!rest.length) {
      console.log(color.bold(color.brightCyan("InfinityPackageManager")) + "  " + color.dim("Infinity.Inc") + "  " + color.brightGreen("v" + versionLib.getPkgVersion()));
      const inst = registry.list();
      if (inst.length) {
        console.log(i18n.t("installedPkgs") + ":");
        for (const p of inst) {
          console.log("  " + color.cyan(p.name) + "  v" + (p.version || "?"));
        }
      }
      return;
    }
    const name = rest[0];
    const pkg = sources.find(name);
    const reg = registry.get(name);
    if (reg) console.log(color.cyan(name) + "  " + i18n.t("versionInstalled") + " v" + reg.version);
    if (pkg) {
      console.log(color.cyan(pkg.name) + "  " + i18n.t("versionLatest") + " v" + pkg.latest.version + "  (" + pkg.versions.length + ")");
      console.log(i18n.t("versionAll"));
      for (const v of pkg.versions) {
        const mark = reg && reg.version === v.version ? color.green(" *") : "";
        console.log("  v" + v.version + "  " + v.fileName + mark);
      }
    } else if (!reg) {
      log.error(i18n.t("pkgNotFound") + ": " + name);
    }
  }
  async function pluginCommand(rest, flags) {
    flags = flags || {};
    const sub = rest[0] || "search";
    const plugin = requireModule("src/plugin.js");
    if (sub === "path") {
      const name = rest[1];
      if (name) {
        console.log(plugin.pluginPath(name));
      } else {
        console.log(plugin.PLUGIN_DIR);
      }
      return;
    }
    if (sub === "search") {
      const kw = rest.slice(1).join(" ");
      const hits = plugin.search(kw);
      if (!hits.length) {
        if (!kw) {
          log.info("\u6CA1\u6709\u53EF\u7528\u7684\u63D2\u4EF6");
          log.info('\u8FD0\u884C "ipm get" \u62C9\u53D6\u63D2\u4EF6\u5217\u8868');
        } else {
          log.info("\u6CA1\u6709\u5339\u914D\u7684\u63D2\u4EF6: " + kw);
        }
        return;
      }
      return printPluginList(hits);
    }
    if (sub === "add") {
      const arg = rest.slice(1).join(",");
      const names = arg.split(",").map((s) => s.trim()).filter(Boolean);
      if (!names.length) {
        log.error("\u7528\u6CD5: ipm plugin add <name1,name2,...>");
        return;
      }
      if (!plugin.findAvailable(names[0])) {
        try {
          const { fetchAll } = requireModule("src/update-lib.js");
          log.step("\u62C9\u53D6\u63D2\u4EF6\u5217\u8868...");
          await fetchAll({});
        } catch (_) {
        }
      }
      return plugin.add(names, {});
    }
    if (sub === "del" || sub === "remove") {
      const arg = rest.slice(1).join(",");
      const names = arg.split(",").map((s) => s.trim()).filter(Boolean);
      if (!names.length) {
        log.error("\u7528\u6CD5: ipm plugin del <name1,name2,...>");
        return;
      }
      return plugin.del(names);
    }
    if (sub === "update") {
      const arg = rest.slice(1).join(",");
      const names = arg ? arg.split(",").map((s) => s.trim()).filter(Boolean) : null;
      return plugin.update(names);
    }
    if (sub === "pack") {
      const zipPath = rest[1];
      const pname = rest[2];
      const pver = rest[3];
      const pco = rest[4] || "null";
      const outDir = flags && flags.d ? flags.d : null;
      if (!zipPath || !pname || !pver) {
        log.error("\u7528\u6CD5: ipm plugin pack <zip> <name> <version> [company] [-d <outdir>]");
        return;
      }
      try {
        const r = plugin.pack(zipPath, pname, pver, pco, outDir);
        log.success("\u5DF2\u751F\u6210 " + r.file);
        console.log("  \u8F93\u5165: " + formatBytes(r.sizeIn));
        console.log("  \u8F93\u51FA: " + formatBytes(r.sizeOut) + "  (" + (r.sizeOut / r.sizeIn * 100).toFixed(1) + "%)");
        console.log("");
        console.log("  name.txt \u5185\u5BB9:");
        console.log("    " + r.nameTxt.trim());
      } catch (e) {
        log.error("\u6253\u5305\u5931\u8D25: " + e.message);
      }
      return;
    }
    if (sub === "list") {
      const inst = plugin.listInstalled();
      if (!inst.length) {
        log.info("\u672A\u5B89\u88C5\u4EFB\u4F55\u63D2\u4EF6");
        return;
      }
      console.log("\u5DF2\u5B89\u88C5\u63D2\u4EF6:");
      for (const p of inst) {
        console.log("  " + PC.cyan + p.name + PC.reset + "  v" + p.version + "  " + PC.gray + p.path + PC.reset);
      }
      return;
    }
    log.error("\u7528\u6CD5: ipm plugin [path|search|add|del|update|list]");
  }
  function printPluginList(list) {
    if (!list.length) {
      log.info("\u6CA1\u6709\u53EF\u7528\u7684\u63D2\u4EF6");
      return;
    }
    console.log("\u53EF\u7528\u7684\u63D2\u4EF6:  " + list.length);
    console.log("");
    for (const p of list) {
      const co = p.company && p.company !== "null" ? PC.gray + "  " + p.company + PC.reset : "";
      const inst = p.installed ? PC.green + "  [\u5DF2\u5B89\u88C5 v" + p.installed.version + "]" + PC.reset : "";
      console.log("  " + PC.cyan + p.name + PC.reset + co + inst);
      if (p.latest) {
        console.log("      v" + p.latest.version + "  " + p.latest.fileName + "  " + PC.gray + (p.latest.size ? formatBytes(p.latest.size) : "") + PC.reset);
      }
    }
  }
  async function pakCommand(rest, flags) {
    if (!rest.length || rest[0] === "list") return pakList();
    const sub = rest[0];
    if (sub === "add") {
      const name = rest[1], url = rest[2];
      if (!name || !url) {
        log.error(i18n.t("pakAddUsage"));
        return;
      }
      const r = pak.add(name, url, flags);
      if (!r.ok) {
        const key = r.error;
        const msg = i18n.t(key) !== key ? i18n.t(key) : key;
        log.error(msg);
        if (key === "nameExists") log.warn(i18n.t("pakForceHint"));
        return;
      }
      log.success(i18n.t("pakAdded") + ": " + r.pkg.name);
      return;
    }
    if (sub === "del" || sub === "delete" || sub === "remove" || sub === "rm") {
      const name = rest[1];
      if (!name) {
        log.error(i18n.t("pakDelUsage"));
        return;
      }
      const r = pak.remove(name);
      if (!r.ok) {
        log.error(i18n.t("pakNotFound") + ": " + name);
        return;
      }
      log.success(i18n.t("pakRemoved") + ": " + name);
      return;
    }
    log.error(i18n.t("pakListUsage"));
  }
  function pakList() {
    const all = pak.list();
    console.log(i18n.t("pakHeader") + ":  (" + all.length + ")");
    if (!all.length) {
      log.info(i18n.t("pakEmpty"));
      return;
    }
    console.log("");
    for (const p of all) {
      console.log("  " + color.cyan(p.name));
      if (p.file) console.log("    " + color.gray(i18n.t("pakFile") + ": " + p.file));
      console.log("    " + color.gray(i18n.t("pakUrl") + ": " + p.url));
      console.log("");
    }
  }
  function clearTemp() {
    const tempdir = config.get("tempdir");
    if (!fs.existsSync(tempdir)) {
      log.info(i18n.t("tempDirNotExist") + ": " + tempdir);
      return;
    }
    const entries = fs.readdirSync(tempdir).filter(function(n) {
      return n !== ".gitkeep" && n.indexOf(".ipm.pids") !== 0 && n.indexOf(".ipm-web") !== 0;
    });
    for (const e of entries) rmrf(path2.join(tempdir, e));
    log.success(i18n.t("tempCleared") + " " + tempdir + "  (" + entries.length + ")");
  }
  async function settings(rest) {
    if (!rest.length || rest[0] === "list") {
      const all = config.list();
      console.log(i18n.t("settingsHeader") + ":");
      for (const k of Object.keys(all)) console.log("  " + color.cyan(k) + " = " + all[k]);
      return;
    }
    const key = rest[0];
    if (rest.length === 1) {
      console.log(key + " = " + config.get(key));
      return;
    }
    const value = rest.slice(1).join(" ");
    config.set(key, value);
    if (key === "lang") i18n.reload();
    log.success(i18n.t("settingUpdated") + " " + key + " = " + value);
  }
  async function lang(rest) {
    if (!rest.length || rest[0] === "list") return langList();
    const sub = rest[0];
    if (sub === "get") {
      log.step(i18n.t("langGetting"));
      const { fetchLangs } = requireModule("src/langfetch.js");
      await fetchLangs({});
      return;
    }
    if (sub === "set") {
      const name = rest[1];
      if (!name) {
        console.log(i18n.t("langUsage"));
        return;
      }
      const file = path2.join(i18n.LANG_DIR, name + ".lang");
      if (!fs.existsSync(file)) {
        log.error(i18n.t("langNotFound") + ": " + name);
        return;
      }
      config.set("lang", name);
      i18n.reload();
      log.success(i18n.t("langSetOK") + ": " + name);
      return;
    }
    log.error(i18n.t("langUsage"));
  }
  function langList() {
    const cur = i18n.current();
    const all = i18n.listLangs();
    console.log(i18n.t("langCurrent") + ": " + color.cyan(cur));
    if (!all.length) {
      log.warn(i18n.t("noAvailablePkgs"));
      return;
    }
    console.log(i18n.t("langAvailable") + ":");
    for (const name of all) {
      const meta = i18n.info(name);
      const display = meta && meta.displayName ? meta.displayName : name;
      const mark = name === cur ? color.green(" *") : "";
      console.log("  " + color.cyan(name) + "  " + color.gray(display) + mark);
    }
  }
  async function repairCommand(rest) {
    const shortcut = requireModule("src/shortcut.js");
    const arg = rest[0];
    if (!arg) {
      log.error("\u7528\u6CD5: ipm repair <name>  |  ipm repair *all");
      return;
    }
    if (process.platform !== "win32") {
      log.warn("repair \u4EC5\u652F\u6301 Windows");
      return;
    }
    let targets;
    if (arg === "*all") {
      targets = registry.list().filter(function(p) {
        if (!p.path) return false;
        try {
          return fs.existsSync(p.path) && fs.statSync(p.path).isDirectory();
        } catch (_) {
          return false;
        }
      });
    } else {
      const info = registry.get(arg);
      if (!info) {
        log.error("\u672A\u5B89\u88C5: " + arg);
        return;
      }
      targets = [info];
    }
    if (!targets.length) {
      log.info("\u6CA1\u6709\u53EF\u4FEE\u590D\u7684\u5305");
      return;
    }
    let okN = 0, failN = 0;
    for (const p of targets) {
      if (!p.path || !fs.existsSync(p.path)) {
        log.warn("  " + p.name + ": \u8DEF\u5F84\u4E0D\u5B58\u5728\uFF0C\u8DF3\u8FC7");
        failN++;
        continue;
      }
      let isDir = false;
      try {
        isDir = fs.statSync(p.path).isDirectory();
      } catch (_) {
      }
      if (!isDir) {
        log.info("  " + p.name + ": \u975E\u4FBF\u643A\u7248\uFF0C\u8DF3\u8FC7");
        continue;
      }
      const r = shortcut.createAll(p.name, p.path);
      if (r.ok) {
        log.success("  " + p.name + ": \u5FEB\u6377\u65B9\u5F0F\u5DF2\u4FEE\u590D (" + r.created.join(" + ") + ")");
        okN++;
      } else {
        log.error("  " + p.name + ": " + r.error);
        failN++;
      }
    }
    log.success("\u4FEE\u590D\u5B8C\u6210: " + okN + " ok" + (failN ? " / " + failN + " fail" : ""));
  }
  module2.exports = {
    dispatch,
    parseArgs: parseArgs2,
    buildHelpText,
    unknownCommand,
    highlightCmd,
    paintCmd,
    listAvailable,
    listInstalled,
    searchPackages,
    pakCommand,
    taskCommand,
    clearTemp,
    settings,
    lang,
    versionCommand,
    selfUpdate,
    packageUpdate,
    webCommand
  };
});
module.exports = runtime.requireModule("src/cli.js");
