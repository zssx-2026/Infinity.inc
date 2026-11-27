/* src/login.js - expanded from InfinityPackageManager/InfinityPackageManager/bundle.js.
 * Regenerate with: node work/ipm-expand.mjs
 */
"use strict";
var runtime = require("./_bundle-runtime.js");
var requireModule = runtime.requireModule;
runtime.define("src/login.js", function (exports2, module2) {
  "use strict";
  var { spawn } = require("child_process");
  var net = requireModule("src/net.js");
  var auth = requireModule("src/auth.js");
  var i18n = requireModule("src/i18n.js");
  var { color, log } = requireModule("src/utils.js");
  var SCOPES = "repo,read:user,user:email";
  var APP_NAME = "InfinityPackageManager";
  var RED = "\x1B[31m";
  var YEL = "\x1B[33m";
  var CYA = "\x1B[36m";
  var GRN = "\x1B[32m";
  var DIM = "\x1B[90m";
  var RST = "\x1B[0m";
  var BLD = "\x1B[1m";
  function buildTokenUrl() {
    return "https://github.com/settings/tokens/new?scopes=" + encodeURIComponent(SCOPES) + "&description=" + encodeURIComponent(APP_NAME + " (" + (/* @__PURE__ */ new Date()).toISOString().slice(0, 10) + ")");
  }
  function openBrowser(url) {
    return new Promise(function(resolve) {
      let cmd, args2;
      if (process.platform === "win32") {
        cmd = "cmd";
        args2 = ["/c", "start", '""', url];
      } else if (process.platform === "darwin") {
        cmd = "open";
        args2 = [url];
      } else {
        cmd = "xdg-open";
        args2 = [url];
      }
      try {
        const child = spawn(cmd, args2, { detached: true, stdio: "ignore", windowsHide: true });
        child.on("error", function() {
          resolve(false);
        });
        child.unref();
        resolve(true);
      } catch (_) {
        resolve(false);
      }
    });
  }
  function ask(question) {
    return new Promise(function(resolve) {
      const rl = global.__ipm_rl;
      if (rl && rl.question) {
        rl.question(question, function(a) {
          resolve(String(a || ""));
        });
        return;
      }
      process.stdout.write(question);
      let buf = "";
      function onData(c) {
        buf += String(c);
        const i = buf.indexOf("\n");
        if (i === -1 && buf.indexOf("\r") === -1) return;
        process.stdin.removeListener("data", onData);
        resolve(buf.split(/[\r\n]/)[0]);
      }
      process.stdin.setEncoding("utf8");
      process.stdin.on("data", onData);
      process.stdin.resume();
    });
  }
  async function verifyToken(token) {
    const res = await net.httpGetWithRetry("https://api.github.com/user", {
      headers: { authorization: "Bearer " + token, accept: "application/vnd.github+json" }
    });
    if (res.statusCode === 200) {
      try {
        return JSON.parse(res.body.toString("utf8"));
      } catch (_) {
        return {};
      }
    }
    return null;
  }
  function maskToken(t) {
    if (!t) return "(\u7A7A)";
    if (t.length <= 12) return t;
    return t.slice(0, 8) + "..." + t.slice(-4);
  }
  async function login() {
    const existing = auth.load();
    if (existing && existing.token) {
      console.log(CYA + "i" + RST + " \u5DF2\u767B\u5F55\u4E3A: " + BLD + (existing.username || "?") + RST);
      return;
    }
    const url = buildTokenUrl();
    console.log("");
    console.log("  " + CYA + "\u8BF7\u8BBF\u95EE\u4EE5\u4E0B\u94FE\u63A5\u521B\u5EFA GitHub Token" + RST);
    console.log("");
    console.log("  " + DIM + "1." + RST + " \u5728\u6253\u5F00\u7684\u9875\u9762\u70B9\u51FB " + YEL + "Generate new token (classic)" + RST);
    console.log("  " + DIM + "2." + RST + " \u786E\u8BA4\u6743\u9650: " + YEL + "repo, read:user, user:email" + RST);
    console.log("  " + DIM + "3." + RST + " \u70B9\u51FB\u751F\u6210\u5E76\u590D\u5236 token");
    console.log("");
    console.log("  URL: " + CYA + url + RST);
    console.log("");
    const opened = await openBrowser(url);
    if (opened) {
      console.log(GRN + "+" + RST + " \u5DF2\u6253\u5F00\u6D4F\u89C8\u5668");
    } else {
      console.log(YEL + "!" + RST + " \u65E0\u6CD5\u81EA\u52A8\u6253\u5F00\u6D4F\u89C8\u5668\uFF0C\u8BF7\u624B\u52A8\u590D\u5236\u4E0A\u9762\u7684 URL");
    }
    console.log("");
    const token = (await ask(CYA + "\u7C98\u8D34 Token" + RST + ": ")).trim();
    if (!token) {
      console.log(RED + "x" + RST + " \u5DF2\u53D6\u6D88");
      return;
    }
    console.log("  " + DIM + "\u6536\u5230 Token: " + RST + maskToken(token));
    if (!/^(ghp_|github_pat_|gho_|ghu_|ghs_|ghr_)/.test(token)) {
      console.log(YEL + "!" + RST + " Token \u683C\u5F0F\u4E0D\u5E38\u89C1\uFF08\u901A\u5E38\u4EE5 ghp_ \u5F00\u5934\uFF09\uFF0C\u7EE7\u7EED\u9A8C\u8BC1...");
    }
    console.log(CYA + "i" + RST + " \u9A8C\u8BC1\u4E2D...");
    const user = await verifyToken(token);
    if (!user) {
      console.log(RED + "x" + RST + " Token \u65E0\u6548\u6216\u7F51\u7EDC\u5931\u8D25");
      console.log("  " + DIM + "\u4F7F\u7528\u7684 Token: " + RST + maskToken(token));
      console.log("  " + DIM + "\u8BF7\u68C0\u67E5:" + RST);
      console.log("    - Token \u662F\u5426\u5B8C\u6574\u590D\u5236");
      console.log("    - \u6743\u9650\u662F\u5426\u5305\u542B " + YEL + "repo" + RST);
      console.log("    - \u7F51\u7EDC\u662F\u5426\u80FD\u8BBF\u95EE api.github.com");
      return;
    }
    auth.save({
      token,
      username: user.login,
      email: user.email || "",
      scopes: SCOPES,
      loggedAt: (/* @__PURE__ */ new Date()).toISOString()
    });
    console.log(GRN + "+" + RST + " \u767B\u5F55\u6210\u529F: " + BLD + CYA + user.login + RST);
  }
  module2.exports = { login, ask, verifyToken, buildTokenUrl, openBrowser };
});
module.exports = runtime.requireModule("src/login.js");
