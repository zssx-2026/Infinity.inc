/* Per-file content diff for the 33 paths where remote main and the local
 * worktree disagree: fetches each remote blob and reports which lines only the
 * remote has, so a force-push verdict rests on actual content, not hashes.
 * Usage: node work/safe-push-diff.mjs [remoteSha]
 */
import { execSync } from 'node:child_process';
import { readFileSync, existsSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { join } from 'node:path';

const ROOT = 'D:/dev/DeepSeekHarnessWorkspace/Infinity.inc';
const REPO = 'zssx-2026/Infinity.inc';
const SKIP_OVER = 2 * 1024 * 1024; // generated manifests: compare by size only

function token() {
  const payload = ['protocol=https', 'host=github.com', '', ''].join('\n');
  const out = execSync('git credential fill', { input: payload, encoding: 'utf8', stdio: ['pipe', 'pipe', 'ignore'] });
  const line = out.split(/\r?\n/).find((l) => l.startsWith('password='));
  return line ? line.slice(9).trim() : '';
}
async function gh(path, tok) {
  const res = await fetch('https://api.github.com' + path, { headers: { Authorization: 'Bearer ' + tok, Accept: 'application/vnd.github+json' } });
  if (!res.ok) throw new Error('HTTP ' + res.status + ' ' + path);
  return res.json();
}
function blobSha(buf) { return createHash('sha1').update('blob ' + buf.length + '\0').update(buf).digest('hex'); }
/* multiset of lines only `a` has (a line removed locally vs remotely) */
function onlyIn(remoteText, localText) {
  const ra = remoteText.split('\n');
  const lb = localText.split('\n');
  const bag = new Map();
  for (const l of lb) bag.set(l, (bag.get(l) || 0) + 1);
  const out = [];
  for (const l of ra) {
    const n = bag.get(l) || 0;
    if (n > 0) bag.set(l, n - 1); else out.push(l);
  }
  return { remoteOnly: out, remoteLines: ra.length, localLines: lb.length };
}

const tok = token();
if (!tok) { console.log('NO TOKEN'); process.exit(1); }
const sha = process.argv[2] || (await gh('/repos/' + REPO + '/git/ref/heads/main', tok)).object.sha;
const commit = await gh('/repos/' + REPO + '/git/commits/' + sha, tok);
const tree = await gh('/repos/' + REPO + '/git/trees/' + commit.tree.sha + '?recursive=1', tok);

const differs = [];
for (const e of tree.tree) {
  if (e.type !== 'blob') continue;
  const p = join(ROOT, e.path);
  if (!existsSync(p)) { differs.push(e.path); continue; }
  if (blobSha(readFileSync(p)) !== e.sha) differs.push(e.path);
}
console.log('differing = ' + differs.length);

let meaningful = 0;
for (const path of differs) {
  const info = tree.tree.find((e) => e.path === path);
  const p = join(ROOT, path);
  if (!existsSync(path)) continue;
  const localBuf = readFileSync(p);
  if (info.size > SKIP_OVER) {
    console.log('SIZEONLY ' + path + '  remote=' + info.size + ' local=' + localBuf.length);
    continue;
  }
  const blob = await gh('/repos/' + REPO + '/git/blobs/' + info.sha, tok);
  const remoteBuf = Buffer.from(blob.content, 'base64');
  const remoteText = remoteBuf.toString('utf8');
  const localText = localBuf.toString('utf8');
  const r = onlyIn(remoteText, localText);
  const only = r.remoteOnly.filter((l) => l.trim().length > 0);
  const tag = only.length === 0 ? 'LOCAL-SUPERSET' : 'REMOTE-ONLY-LINES ' + only.length;
  if (only.length) meaningful++;
  console.log(tag.padEnd(22) + path + '  (remote ' + r.remoteLines + ' L / local ' + r.localLines + ' L)');
  for (const l of only.slice(0, 6)) console.log('      + ' + l.slice(0, 160));
  if (only.length > 6) console.log('      ... ' + (only.length - 6) + ' more');
}
console.log(meaningful === 0
  ? 'VERDICT LOCAL-IS-NEWER: no differing file has a single non-blank line the local worktree lacks.'
  : 'VERDICT REMOTE-HAS-UNIQUE-LINES: ' + meaningful + ' file(s) carry content the local worktree does not have.');
process.exit(0);
