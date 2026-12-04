// Download _bundles-manifest.json from the workspace-backup-full release to local.
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';

const ROOT = process.cwd();
const OWNER_REPO = 'zssx-2026/backup';
const TAG = process.env.BACKUP_TAG || 'workspace-backup-full';

function getToken() {
  const env = process.env.gittoken_zssx_2026_1 || process.env['gittoken_zssx-2026-1'] || process.env['gittoken_zssx-2026_1'];
  if (env) return env;
  const r = spawnSync('git', ['credential', 'fill'], { input: 'protocol=https\nhost=github.com\n\n', encoding: 'utf8' });
  for (const l of String(r.stdout || '').split(/\r?\n/)) if (l.startsWith('password=')) return l.slice('password='.length).trim();
  throw new Error('no token');
}

const token = getToken();
const api = { 'User-Agent': 'dl-manifest', 'Authorization': 'Bearer ' + token, 'Accept': 'application/vnd.github+json' };
const relRes = await fetch('https://api.github.com/repos/' + OWNER_REPO + '/releases/tags/' + TAG, { headers: api });
if (!relRes.ok) { console.error('release HTTP ' + relRes.status); process.exit(1); }
const rel = await relRes.json();
const asset = (rel.assets || []).find(a => a.name === '_bundles-manifest.json');
if (!asset) { console.error('manifest asset missing on release ' + rel.id); process.exit(1); }
const dl = await fetch('https://api.github.com/repos/' + OWNER_REPO + '/releases/assets/' + asset.id, {
  headers: { 'User-Agent': 'dl-manifest', 'Authorization': 'Bearer ' + token, 'Accept': 'application/octet-stream' }
});
if (!dl.ok) { console.error('asset download HTTP ' + dl.status); process.exit(1); }
const buf = Buffer.from(await dl.arrayBuffer());
const dest = path.join(ROOT, 'work', 'backup-bundles', '_bundles-manifest.json');
fs.mkdirSync(path.dirname(dest), { recursive: true });
if (buf.length !== asset.size) { console.error('size mismatch got=' + buf.length + ' remote=' + asset.size); process.exit(1); }
fs.writeFileSync(dest, buf);
const mf = JSON.parse(buf.toString('utf8'));
console.log('MANIFEST-DOWNLOADED bytes=' + buf.length + ' files=' + (mf.files ? mf.files.length : 0) + ' bundles=' + (mf.bundles ? mf.bundles.length : 0) + ' path=' + dest);