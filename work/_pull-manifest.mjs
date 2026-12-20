/* Pull the fresh bundle manifest from the backup release back into the local
 * coverage source, so the coverage gate reads what is actually on GitHub. */
import fs from 'node:fs';
import path from 'node:path';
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
const rel = await (await fetch('https://api.github.com/repos/zssx-2026/backup/releases/tags/workspace-backup-full', {
  headers: { 'User-Agent': 'backup-pack', Authorization: 'Bearer ' + TOKEN, Accept: 'application/vnd.github+json' }
})).json();
const asset = (rel.assets || []).find((a) => a.name === '_bundles-manifest.json');
if (!asset) { console.error('manifest asset missing'); process.exit(2); }
const res = await fetch(asset.url, { headers: { 'User-Agent': 'backup-pack', Authorization: 'Bearer ' + TOKEN, Accept: 'application/octet-stream' } });
const buf = Buffer.from(await res.arrayBuffer());
if (buf.length !== asset.size) { console.error('size mismatch got=' + buf.length + ' want=' + asset.size); process.exit(2); }
const mf = JSON.parse(buf.toString('utf8'));
const dest = path.join(ROOT, 'work', 'backup-bundles', '_bundles-manifest.json');
const bak = dest + '.old40908';
if (fs.existsSync(dest) && !fs.existsSync(bak)) fs.renameSync(dest, bak);
fs.writeFileSync(dest, buf);
console.log('PULLED manifest files=' + mf.files.length + ' bundles=' + (mf.bundles ? mf.bundles.length : '?') + ' bytes=' + buf.length);
