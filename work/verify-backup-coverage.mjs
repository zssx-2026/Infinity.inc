// Verify backup manifest covers a set of paths (bytes match per file, optional sha sample).
// Usage: node work/verify-backup-coverage.mjs <path> [<path> ...]
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';

const ROOT = process.cwd();
const mfPath = path.join(ROOT, 'work', 'backup-bundles', '_bundles-manifest.json');
if (!fs.existsSync(mfPath)) { console.error('manifest missing: ' + mfPath); process.exit(1); }
const mf = JSON.parse(fs.readFileSync(mfPath, 'utf8'));
if (mf.format !== 'infinity-backup-bundles/v1' || !Array.isArray(mf.files)) { console.error('bad manifest shape'); process.exit(1); }
const byPath = new Map();
for (const f of mf.files) byPath.set(f.path, f);
console.log('manifest files=' + mf.files.length + ' bundles=' + (mf.bundles ? mf.bundles.length : '?'));

// release-binaries manifest: SKIP_REL-excluded binaries anchored as GitHub assets
const binPath = path.join(ROOT, 'work', 'release-binaries-manifest.json');
let binCount = 0;
const byBin = new Map();
if (fs.existsSync(binPath)) {
  const bm = JSON.parse(fs.readFileSync(binPath, 'utf8'));
  if (bm.format === 'release-binaries/v1' && Array.isArray(bm.files)) {
    for (const f of bm.files) byBin.set(f.path, f);
    binCount = bm.files.length;
  }
}
console.log('release-binaries anchored=' + binCount);

const targets = process.argv.slice(2);
if (targets.length === 0) { console.error('no targets'); process.exit(2); }

function walk(abs, rel, out) {
  const st = fs.lstatSync(abs);
  if (st.isDirectory()) {
    for (const n of fs.readdirSync(abs).sort()) walk(path.join(abs, n), rel ? rel + '/' + n : n, out);
  } else if (st.isFile()) {
    out.push({ rel: rel, bytes: st.size });
  }
}

let files = 0, missing = 0, bytesMismatch = 0, shaChecked = 0, shaBad = 0, notCoveredBytes = 0;
for (const t of targets) {
  const abs = path.join(ROOT, t);
  if (!fs.existsSync(abs)) { console.log('SKIP absent ' + t); continue; }
  const relT = t.replace(/\\/g, '/').replace(/\/$/, '');
  const list = [];
  walk(abs, relT, list);
  let miss = 0, bad = 0;
  for (const f of list) {
    files++;
    if (f.rel === 'work/backup-bundles/_bundles-manifest.json') continue; // self: uploaded as its own release asset (verified by verify-backup-release.mjs)
    const m = byPath.get(f.rel) || byBin.get(f.rel);
    if (!m) { missing++; miss++; notCoveredBytes += f.bytes; continue; }
    if (m.bytes !== f.bytes) { bytesMismatch++; bad++; }
  }
  console.log((miss || bad ? 'PARTIAL' : 'COVERED ') + ' ' + relT + ' files=' + list.length + ' missing=' + miss + ' sizeMismatch=' + bad);
}

// sha256 spot check: up to 40 files spread across targets (proves content, not just size)
for (const t of targets) {
  const abs = path.join(ROOT, t);
  if (!fs.existsSync(abs)) continue;
  const relT = t.replace(/\\/g, '/').replace(/\/$/, '');
  const list = [];
  walk(abs, relT, list);
  const stride = Math.max(1, Math.floor(list.length / 10));
  for (let i = 0; i < list.length && shaChecked < 40; i += stride) {
    const f = list[i];
    const m = byPath.get(f.rel) || byBin.get(f.rel);
    if (!m || m.sha256 !== f.sha256 && !m.sha256) continue;
    const h = crypto.createHash('sha256').update(fs.readFileSync(path.join(ROOT, f.rel.replace(/\//g, path.sep)))).digest('hex');
    shaChecked++;
    if (h !== m.sha256) { shaBad++; console.log('SHA-MISMATCH ' + f.rel); }
  }
}

console.log('COVERAGE files=' + files + ' missing=' + missing + ' sizeMismatch=' + bytesMismatch + ' shaChecked=' + shaChecked + ' shaBad=' + shaBad + ' uncoveredBytes=' + notCoveredBytes + ' binAnchored=' + binCount);
const ok = missing === 0 && bytesMismatch === 0 && shaBad === 0 && shaChecked > 0;
console.log(ok ? 'COVERAGE-PASS' : 'COVERAGE-FAIL');
process.exit(ok ? 0 : 1);