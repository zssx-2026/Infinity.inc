
const fs = require('node:fs');
const p = 'shell/main.js';
let s = fs.readFileSync(p, 'utf8');
const reps = [
  ["const big = Buffer.alloc(8 * 1024 * 1024);", "const big = Buffer.alloc(24 * 1024 * 1024);"],
  ["setTimeout(pump, 90);", "setTimeout(pump, 150);"],
  ["out.steps.started = v;\n        if (v.items[0]) { out.steps.startedDiskBytes = sizeOf(v.items[0].file); }",
   "v.diskBytes = v.items[0] ? sizeOf(v.items[0].file) : -1;\n        out.steps.started = v;"],
  ["out.steps.paused = v;\n        if (v.items[0]) { out.steps.pausedDiskBytes = sizeOf(v.items[0].file); }",
   "v.diskBytes = v.items[0] ? sizeOf(v.items[0].file) : -1;\n        out.steps.paused = v;"],
  ["out.steps.frozen = v;\n        if (v.items[0]) { out.steps.frozenDiskBytes = sizeOf(v.items[0].file); }",
   "v.diskBytes = v.items[0] ? sizeOf(v.items[0].file) : -1;\n        out.steps.frozen = v;"],
  ["out.steps.resumed = v;\n        if (v.items[0]) { out.steps.resumedDiskBytes = sizeOf(v.items[0].file); }",
   "v.diskBytes = v.items[0] ? sizeOf(v.items[0].file) : -1;\n        out.steps.resumed = v;"],
  ["out.steps.canceled = v;\n        if (v.items[0]) { out.steps.canceledDiskExists = fs.existsSync(v.items[0].file || ''); }",
   "v.diskBytes = v.items[0] ? sizeOf(v.items[0].file) : -1;\n        v.diskExists = v.items[0] ? fs.existsSync(v.items[0].file || '') : null;\n        out.steps.canceled = v;"],
  ["out.steps.small = v;\n        const it = v.items[0];\n        if (it) {\n          out.steps.smallDiskBytes = sizeOf(it.file);",
   "out.steps.small = v;\n        const it = v.items[0];\n        if (it) {\n          v.diskBytes = sizeOf(it.file);"],
  ["try { out.steps.smallSha = crypto.createHash('sha256').update(fs.readFileSync(it.file)).digest('hex'); } catch (e) { out.steps.smallSha = ''; }",
   "try { v.sha = crypto.createHash('sha256').update(fs.readFileSync(it.file)).digest('hex'); } catch (e) { v.sha = ''; }"],
  [".then(function (v) { out.steps.resumeClick = v; return sleep(900); })", ".then(function (v) { out.steps.resumeClick = v; return sleep(600); })"]
];
let changed = 0;
for (const [a, b] of reps) {
  if (s.includes(a)) { s = s.replace(a, b); changed += 1; } else { console.log('MISS: ' + a.slice(0, 60)); }
}
fs.writeFileSync(p, s, 'utf8');
console.log('changed=' + changed + '/' + reps.length);
