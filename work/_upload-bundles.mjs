import fs from 'node:fs';
import path from 'node:path';
import { spawnSync } from 'node:child_process';

const cred = spawnSync('git', ['credential', 'fill'], { input: 'protocol=https\nhost=github.com\n\n', encoding: 'utf8' });
let token = (cred.stdout.split(/\r?\n/).find((l) => l.startsWith('password=')) || '').slice(9);
if (!token) { token = process.env['gittoken_zssx-2026_1'] || ''; }
if (!token) { console.error('no token'); process.exit(1); }
const H = { Authorization: `Bearer ${token}`, Accept: 'application/vnd.github+json', 'User-Agent': 'backup' };
const REPO = 'zssx-2026/backup';
const TAG = 'workspace-backup-full';
const root = path.join(process.cwd(), 'work', 'backup-bundles');

const relRes = await fetch(`https://api.github.com/repos/${REPO}/releases/tags/${TAG}`, { headers: H });
const rel = await relRes.json();
const existing = new Map((rel.assets || []).map((a) => [a.name, a.size]));

for (const name of process.argv.slice(2)) {
  const file = path.join(root, name);
  if (!fs.existsSync(file)) { console.log('missing', name); continue; }
  const buf = fs.readFileSync(file);
  if (existing.get(name) === buf.length) { console.log('already', name); continue; }
  const res = await fetch(`https://uploads.github.com/repos/${REPO}/releases/${rel.id}/assets?name=${encodeURIComponent(name)}`, {
    method: 'POST', headers: { ...H, 'Content-Type': 'application/octet-stream' }, body: buf,
  });
  const body = await res.json().catch(() => ({}));
  console.log(name, res.status, body.state || body.message || '', buf.length);
}
