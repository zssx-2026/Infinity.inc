/* Audit what is actually on the backup release: list every asset and mark
 * which of the 33 anchored binaries plus bundle volumes survived the prune. */
import fs from 'node:fs';
import { spawnSync } from 'node:child_process';
const ROOT = process.cwd();
function token() {
  const env = process.env.gittoken_zssx_2026_1 || process.env['gittoken_zssx-2026_1'];
  if (env) return env;
  const r = spawnSync('git', ['credential', 'fill'], { input: 'protocol=https\nhost=github.com\n\n', encoding: 'utf8', cwd: ROOT });
  for (const l of String(r.stdout || '').split('\n')) if (l.startsWith('password=')) return l.slice(9).trim();
  return null;
}
const TOKEN = token();
if (!TOKEN) { console.error('NO TOKEN'); process.exit(2); }
const H = { 'User-Agent': 'backup-pack', Authorization: 'Bearer ' + TOKEN, Accept: 'application/vnd.github+json' };
const rel = await (await fetch('https://api.github.com/repos/zssx-2026/backup/releases/tags/workspace-backup-full', { headers: H })).json();
console.log('release id=' + rel.id + ' assets=' + rel.assets.length);
const names = new Map(rel.assets.map((a) => [a.name, a.size]));
let bb = 0, bn = 0, other = [];
for (const [n, s] of names) {
  if (/^b\d{4}\.tar\.gz$/.test(n)) { bb++; }
  else if (n === '_bundles-manifest.json') { bn++; }
  else { other.push(n + '  ' + s + 'B'); }
}
console.log('bundles=' + bb + ' manifest=' + bn + ' others=' + other.length);
console.log('=== non-bundle assets ===');
for (const l of other) console.log(l);
const bm = JSON.parse(fs.readFileSync('work/release-binaries-manifest.json', 'utf8'));
let hit = 0; const lost = [];
for (const f of bm.files) {
  const want = f.anchor && f.anchor.asset;
  if (want && names.has(want)) hit++; else lost.push((f.path || '') + '  anchorAsset=' + want);
}
console.log('=== anchored binaries: present=' + hit + ' lost=' + lost.length + ' ===');
for (const l of lost) console.log('LOST ' + l);
