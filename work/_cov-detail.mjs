import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
const ROOT = process.cwd();
const m = JSON.parse(fs.readFileSync('work/backup-bundles/_bundles-manifest.json', 'utf8'));
const byPath = new Map((m.files || []).map(f => [f.path, f]));
const out = { missing: [], mismatch: [] };
function walk(rel) {
  const abs = path.join(ROOT, rel);
  let st; try { st = fs.statSync(abs); } catch (e) { return; }
  if (st.isDirectory()) { for (const n of fs.readdirSync(abs)) walk(rel ? rel + '/' + n : n); return; }
  const f = byPath.get(rel);
  if (!f) out.missing.push(rel + '  ' + st.size + 'B');
  else if (f.bytes !== undefined && f.bytes !== st.size) out.mismatch.push(rel + '  manifest=' + f.bytes + ' disk=' + st.size);
}
for (const n of fs.readdirSync(ROOT)) { if (n === '.git' || n === 'node_modules') continue; walk(n); }
console.log('missing=' + out.missing.length + ' mismatch=' + out.mismatch.length);
for (const l of out.missing) console.log('MISS ' + l);
for (const l of out.mismatch) console.log('DIFF ' + l);
