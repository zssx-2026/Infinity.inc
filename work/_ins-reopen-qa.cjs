const fs = require('node:fs');
const p = 'work/qa-viewer-apps.ps1';
let s = fs.readFileSync(p, 'utf8');
if (s.indexOf('INFINITY_SHELL_PROBE_REOPEN') >= 0) { console.log('ALREADY'); process.exit(0); }
const anchor = "$u = Join-Path $d 'Uninstall.exe'";
const i = s.indexOf(anchor);
if (i < 0) { console.log('ANCHOR-MISSING'); process.exit(1); }
const seg = fs.readFileSync('work/_qa-reopen-seg.ps1', 'utf8').replace(/\r?\n/g, '\r\n');
s = s.slice(0, i) + seg + s.slice(i);
fs.writeFileSync(p, s, 'utf8');
console.log('INSERTED');
