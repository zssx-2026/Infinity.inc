// Verify workspace-backup-full release: count bundles, manifest, bytes vs local report
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';

const ROOT = process.cwd();
const OWNER_REPO = 'zssx-2026/backup';
const TAG = process.env.BACKUP_TAG || 'workspace-backup-full';

function getToken() {
  const env = process.env.gittoken_zssx_2026_1 || process.env['gittoken_zssx-2026_1'];
  if (env) return env;
  const r = spawnSync('git', ['credential', 'fill'], {
    input: 'protocol=https\nhost=github.com\n\n', encoding: 'utf8'
  });
  const lines = String(r.stdout || '').split(/\r?\n/);
  for (const l of lines) if (l.startsWith('password=')) return l.slice('password='.length).trim();
  throw new Error('no token');
}

const token = getToken();
const headers = { 'User-Agent': 'backup-verify', 'Authorization': 'Bearer ' + token, 'Accept': 'application/vnd.github+json' };

const relRes = await fetch('https://api.github.com/repos/' + OWNER_REPO + '/releases/tags/' + TAG, { headers });
if (!relRes.ok) { console.error('release HTTP ' + relRes.status + ' ' + ((await relRes.text()).slice(0, 200))); process.exit(1); }
const rel = await relRes.json();

const assets = [];
let page = 1;
while (true) {
  const r = await fetch('https://api.github.com/repos/' + OWNER_REPO + '/releases/' + rel.id + '/assets?per_page=100&page=' + page, { headers });
  if (!r.ok) { console.error('assets HTTP ' + r.status); process.exit(1); }
  const a = await r.json();
  assets.push(...a);
  if (a.length < 100) break;
  page++;
}

const bundles = assets.filter(a => /^b\d{4}\.tar\.gz$/.test(a.name));
const manifest = assets.find(a => a.name === '_bundles-manifest.json');
const bytes = assets.reduce((s, a) => s + (a.size || 0), 0);
const report = JSON.parse(fs.readFileSync(path.join(ROOT, 'work', 'backup-pack-report.json'), 'utf8'));

console.log('RELEASE-TAG ' + TAG + ' id=' + rel.id);
console.log('assets=' + assets.length + ' bundles=' + bundles.length + ' manifest=' + (manifest ? manifest.size : 'MISSING'));
console.log('totalBytes=' + bytes + ' (' + (bytes / 1073741824).toFixed(2) + ' GB)');
console.log('report bundles=' + report.bundles + ' uploaded=' + report.uploaded + ' failed=' + report.failed + ' unique=' + report.uniqueContents);

let fail = 0;
if (bundles.length !== report.bundles) { console.log('FAIL bundle-count remote=' + bundles.length + ' report=' + report.bundles); fail++; }
if (!manifest) { console.log('FAIL manifest missing'); fail++; }
if (assets.length !== report.bundles + 1) { console.log('FAIL asset-total remote=' + assets.length + ' expected=' + (report.bundles + 1)); fail++; }
if (fail === 0) console.log('BACKUP-RELEASE-VERIFY PASS bundles=' + bundles.length + ' manifest=ok');
process.exit(fail === 0 ? 0 : 1);