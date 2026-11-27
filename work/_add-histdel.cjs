
const fs = require('node:fs');
const p = 'shell/main.js';
let s = fs.readFileSync(p, 'utf8');
const oldBlock = "          state.historyPage = dom;\n          return run('window.__InfinityShell.open(\"about:favorites\",\"current\"); true')\n            .then(function () { return new Promise(function (r) { setTimeout(r, 600); }); })";
if (!s.includes(oldBlock)) { console.log('NO ANCHOR'); process.exit(1); }
const add = [
"          state.historyPage = dom;",
"          /* One row can be dropped without wiping the list: the probe presses",
"           * the row's own button and compares the store, then the rows. */",
"          return run('(function(){var s=window.__InfinityShell;' +",
"            'var btn=document.querySelector(\".view:not([hidden]) .internal-list .internal-row .internal-act\");' +",
"            'var before=s.history.list().length;' +",
"            'if(btn){btn.click();}' +",
"            'return {clicked:!!btn,before:before};})()')",
"            .then(function (r) {",
"              state.historyDelete = r;",
"              return new Promise(function (res) { setTimeout(res, 500); });",
"            })",
"            .then(function () {",
"              return run('(function(){var s=window.__InfinityShell;' +",
"                'var root=document.querySelector(\".view:not([hidden]) .internal\");' +",
"                'return {after:s.history.list().length,' +",
"                'rows:root?root.querySelectorAll(\".internal-row\").length:0};})()');",
"            })",
"            .then(function (r) {",
"              state.historyDelete.after = r.after;",
"              state.historyDelete.rows = r.rows;",
"              return run('window.__InfinityShell.open(\"about:favorites\",\"current\"); true');",
"            })",
"            .then(function () { return new Promise(function (r) { setTimeout(r, 600); }); })"
].join("\n");
s = s.replace(oldBlock, add);
fs.writeFileSync(p, s, 'utf8');
console.log('inserted');
