
const fs = require('node:fs');
const p = 'shell/verify-contract.mjs';
const lines = fs.readFileSync(p, 'utf8').split('\n');
const idx = lines.findIndex(function (l) { return l.indexOf("#dlList [data-dl-action=") >= 0 && l.indexOf('per-row button') >= 0; });
console.log('idx=' + idx);
if (idx < 0) process.exit(1);
lines[idx] = "ok(main.indexOf('#dlList [data-dl-action=') >= 0, 'the probe presses the real per-row button');";
fs.writeFileSync(p, lines.join('\n'), 'utf8');
console.log('fixed');
