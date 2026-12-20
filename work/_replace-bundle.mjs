import fs from 'node:fs';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
const cred = spawnSync('git', ['credential', 'fill'], { input: 'protocol=https\nhost=github.com\n\n', encoding: 'utf8' });
let token = (cred.stdout.split(/\r?\n/).find((l) => l.startsWith('password=')) || '').slice(9);
if (!token) token = process.env['gittoken_zssx-2026_1'] || '';
const H = { Authorization: `Bearer ${token}`, Accept: 'application/vnd.github+json', 'User-Agent': 'backup' };
const REPO = 'zssx-2026/backup';
const name = process.argv[2];
const file = path.join(process.cwd(), 'work', 'backup-bundles', name);
const rel = await (await fetch(`https://api.github.com/repos/${REPO}/releases/tags/workspace-backup-full`, { headers: H })).json();
for (const asset of rel.assets.filter((a) => a.name === name)) {
  const res = await fetch(`https://api.github.com/repos/${REPO}/releases/assets/${asset.id}`, { method: 'DELETE', headers: H });
  console.log('deleted', asset.id, res.status);
}
const buf = fs.readFileSync(file);
const res = await fetch(`https://uploads.github.com/repos/${REPO}/releases/${rel.id}/assets?name=${encodeURIComponent(name)}`, {
  method: 'POST', headers: { ...H, 'Content-Type': 'application/octet-stream' }, body: buf,
});
const body = await res.json().catch(() => ({}));
console.log('uploaded', res.status, body.state || body.message, buf.length);
