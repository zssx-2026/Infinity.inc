
const fs = require('node:fs');
const p = 'shell/verify-contract.mjs';
let s = fs.readFileSync(p, 'utf8');
const reps = [
  ["out.steps.startedDiskBytes = sizeOf(v.items[0].file);", "v.diskBytes = v.items[0] ? sizeOf(v.items[0].file) : -1;"],
  ["out.steps.frozenDiskBytes = sizeOf(v.items[0].file);", "v.diskBytes = v.items[0] ? sizeOf(v.items[0].file) : -1;"],
  ["out.steps.canceledDiskExists = fs.existsSync(v.items[0].file || \\'\\');", "v.diskExists = v.items[0] ? fs.existsSync(v.items[0].file || \\'\\') : null;"]
];
let c = 0;
for (const [a, b] of reps) { if (s.includes(a)) { s = s.replace(a, b); c += 1; } else { console.log('MISS ' + a); } }
fs.writeFileSync(p, s, 'utf8');
console.log('changed=' + c);
