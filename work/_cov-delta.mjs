// List local files created after the full backup that the coverage gate cannot yet see.
import fs from 'node:fs';
import path from 'node:path';
const ROOT = process.cwd();
const mf = JSON.parse(fs.readFileSync('work/backup-bundles/_bundles-manifest.json', 'utf8'));
const byPath = new Map();
for (const f of mf.files) byPath.set(f.path, f);
const bin = JSON.parse(fs.readFileSync('work/release-binaries-manifest.json', 'utf8'));
const byBin = new Map();
for (const f of bin.files) byBin.set(f.path, f);
const dirs = fs.readdirSync('.').filter((n) => { try { return fs.statSync(n).isDirectory(); } catch { return false; } });
const miss = []; const bad = []; let total = 0;
function walk(abs, rel) {
  const st = fs.lstatSync(abs);
  if (st.isDirectory()) { for (const n of fs.readdirSync(abs).sort()) walk(path.join(abs, n), rel ? rel + '/' + n : n); }
  else if (st.isFile()) {
    total++;
    if (rel === 'work/backup-bundles/_bundles-manifest.json') return;
    const m = byPath.get(rel) || byBin.get(rel);
    if (!m) miss.push(rel + '  ' + st.size + 'B');
    else if (m.bytes !== st.size) bad.push(rel + '  now=' + st.size + ' was=' + m.bytes);
  }
}
for (const d of dirs) { if (d === '.git' || d === 'node_modules') continue; walk(d, d); }
console.log('total=' + total + ' missing=' + miss.length + ' sizeMismatch=' + bad.length);
console.log('=== missing (new since backup) ===');
for (const l of miss) console.log(l);
console.log('=== size mismatch ===');
for (const l of bad) console.log(l);
