
const fs = require('node:fs');
const p = 'shell/verify-contract.mjs';
let s = fs.readFileSync(p, 'utf8');
s = s.replace("ok(main.indexOf('setTimeout(pump, 90);') >= 0, 'the probe drips the body so a pause lands mid-transfer');", "ok(main.indexOf('setTimeout(pump, 150);') >= 0, 'the probe drips the body so a pause lands mid-transfer');");
fs.writeFileSync(p, s, 'utf8');
console.log('ok');
