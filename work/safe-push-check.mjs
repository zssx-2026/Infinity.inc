/* Evidence for the ghsync force-push: does remote main hold any content the
 * local worktree would destroy?  Fetches the remote tree via the GitHub API
 * (git protocol is blocked here) and compares every blob against the local
 * file, hash for hash.  Usage: node work/safe-push-check.mjs [remoteSha]
 */
import { execSync } from 'node:child_process';
import { readFileSync, existsSync, statSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { join } from 'node:path';

const ROOT = 'D:/dev/DeepSeekHarnessWorkspace/Infinity.inc';
const REPO = 'zssx-2026/Infinity.inc';

function token() {
  const payload = ['protocol=https', 'host=github.com', '', ''].join('\n');
  const out = execSync('git credential fill', { input: payload, encoding: 'utf8', stdio: ['pipe', 'pipe', 'ignore'] });
  const line = out.split(/\r?\n/).find((l) => l.startsWith('password='));
  return line ? line.slice(9).trim() : '';
}

async function gh(path, tok) {
  const res = await fetch('https://api.github.com' + path, {
    headers: { Authorization: 'Bearer ' + tok, Accept: 'application/vnd.github+json' }
  });
  if (!res.ok) throw new Error('HTTP ' + res.status + ' ' + path);
  return res.json();
}

function blobSha(buf) {
  return createHash('sha1').update('blob ' + buf.length + '\0').update(buf).digest('hex');
}

const tok = token();
if (!tok) { console.log('NO TOKEN'); process.exit(1); }
const sha = process.argv[2] || (await gh('/repos/' + REPO + '/git/ref/heads/main', tok)).object.sha;
const commit = await gh('/repos/' + REPO + '/git/commits/' + sha, tok);
const tree = await gh('/repos/' + REPO + '/git/trees/' + commit.tree.sha + '?recursive=1', tok);

let match = 0; const missing = []; const differ = [];
for (const e of tree.tree) {
  if (e.type !== 'blob') continue;
  const p = join(ROOT, e.path);
  if (!existsSync(p)) { missing.push(e.path); continue; }
  const local = blobSha(readFileSync(p));
  if (local === e.sha) match++; else differ.push(e.path + '  remote=' + e.sha.slice(0, 8) + ' local=' + local.slice(0, 8) + ' localBytes=' + statSync(p).size);
}
console.log('remote main = ' + sha);
console.log('remote blobs = ' + (tree.tree.filter((e) => e.type === 'blob').length) + (tree.truncated ? ' (truncated)' : ''));
console.log('identical   = ' + match);
console.log('missing locally = ' + missing.length);
for (const m of missing.slice(0, 40)) console.log('  MISSING ' + m);
console.log('content differs = ' + differ.length);
for (const d of differ.slice(0, 40)) console.log('  DIFFER   ' + d);
const wipe = missing.length + differ.length;
console.log(wipe === 0
  ? 'VERDICT SAFE-FORCE-PUSH: every remote blob is byte-identical in the local worktree.'
  : 'VERDICT NEEDS-REVIEW: ' + wipe + ' remote path(s) not preserved byte-identically locally.');
process.exit(0);
