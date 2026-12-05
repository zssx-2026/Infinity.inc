import { spawnSync } from 'node:child_process';
import { readFileSync, existsSync } from 'node:fs';

const REPO = 'zssx-2026/Infinity.inc';
const git = (args, opts = {}) => spawnSync('git', args, { encoding: 'utf8', maxBuffer: 64 * 1024 * 1024, ...opts });
const need = (r, tag) => {
  if (r.status !== 0) { console.error('GIT FAIL ' + tag + ': ' + r.stderr); process.exit(1); }
  return (r.stdout || '').trim();
};

// 1) token via git credential fill
const cred = spawnSync('git', ['credential', 'fill'], {
  input: 'protocol=https\nhost=github.com\n\n', encoding: 'utf8'
});
if (cred.status !== 0) { console.error('CRED FAIL: ' + cred.stderr); process.exit(1); }
const token = (cred.stdout.split(/\r?\n/).find(l => l.startsWith('password=')) || '').slice(9);
if (!token) { console.error('NO TOKEN'); process.exit(1); }
console.log('token len=' + token.length);

// 2) local refs
const localSha = need(git(['rev-parse', 'HEAD']), 'HEAD');
const parentSha = need(git(['rev-parse', 'HEAD^']), 'HEAD^');
const BASE = process.argv[2] || 'HEAD^';
const localTree = need(git(['rev-parse', 'HEAD^{tree}']), 'tree');
const baseTree = need(git(['rev-parse', BASE + '^{tree}']), 'baseTree');
console.log('base=' + BASE + ' baseTree=' + baseTree);
const msg = need(git(['log', '-1', '--format=%B']), 'msg');
const aI = need(git(['log', '-1', '--format=%aI']), 'aI');
const cI = need(git(['log', '-1', '--format=%cI']), 'cI');
const aN = need(git(['log', '-1', '--format=%an']), 'an');
const aE = need(git(['log', '-1', '--format=%ae']), 'ae');
console.log('local=' + localSha + ' parent=' + parentSha);
console.log('tree=' + localTree);
console.log('author=' + aN + ' <' + aE + '> ' + aI + ' / ' + cI);

const H = { Authorization: 'Bearer ' + token, Accept: 'application/vnd.github+json', 'X-GitHub-Api-Version': '2022-11-28' };
const api = async (method, path, body) => {
  const r = await fetch('https://api.github.com' + path, {
    method, headers: { ...H, ...(body ? { 'Content-Type': 'application/json' } : {}) },
    body: body ? JSON.stringify(body) : undefined
  });
  const j = await r.json().catch(() => ({}));
  if (!r.ok) { console.error('API ' + method + ' ' + path + ' -> ' + r.status + ' ' + JSON.stringify(j).slice(0, 500)); process.exit(1); }
  return j;
};

// 3) remote head
const ref = await api('GET', '/repos/' + REPO + '/git/ref/heads/main');
const remoteSha = ref.object.sha;
console.log('remote main=' + remoteSha);
if (remoteSha === localSha) { console.log('ALREADY UP TO DATE'); process.exit(0); }
const remoteCommit = await api('GET', '/repos/' + REPO + '/git/commits/' + remoteSha);
if (remoteCommit.tree.sha !== baseTree) { console.error('ABORT: remote tree moved (remote=' + remoteCommit.tree.sha + ' expected base=' + baseTree + ')'); process.exit(2); }

// 4) diff lists (-z, no quoting)
const am = need(git(['diff', '--diff-filter=AM', '--name-only', '-z', BASE + '..HEAD']), 'AM');
const del = need(git(['diff', '--diff-filter=D', '--name-only', '-z', BASE + '..HEAD']), 'D');
const amPaths = am.split('\0').filter(Boolean);
const delPaths = del.split('\0').filter(Boolean);
console.log('A/M=' + amPaths.length + ' D=' + delPaths.length + ' [' + delPaths.join(', ') + ']');

// 5) blobs (concurrency 4)
const entries = [];
const queue = amPaths.slice();
const workers = Array.from({ length: 4 }, async () => {
  while (queue.length) {
    const p = queue.shift();
    const blob = git(['cat-file', 'blob', 'HEAD:' + p], { encoding: 'buffer', maxBuffer: 128 * 1024 * 1024 });
    if (blob.status !== 0) { console.error('CAT-FILE FAIL ' + p + ': ' + blob.stderr); process.exit(1); }
    const b = await api('POST', '/repos/' + REPO + '/git/blobs', { content: Buffer.from(blob.stdout).toString('base64'), encoding: 'base64' });
    entries.push({ path: p, mode: '100644', type: 'blob', sha: b.sha });
  }
});
await Promise.all(workers);
for (const p of delPaths) entries.push({ path: p, mode: '100644', type: 'blob', sha: null });
console.log('tree entries=' + entries.length);

// 6) tree + commit + ref
const tree = await api('POST', '/repos/' + REPO + '/git/trees', { base_tree: baseTree, tree: entries });
console.log('new tree=' + tree.sha + (tree.sha === localTree ? ' == LOCAL' : ' != LOCAL(' + localTree + ')'));
const commit = await api('POST', '/repos/' + REPO + '/git/commits', {
  message: msg, tree: tree.sha, parents: [remoteSha],
  author: { name: aN, email: aE, date: aI },
  committer: { name: aN, email: aE, date: cI }
});
console.log('new commit=' + commit.sha);
console.log('sha match local: ' + (commit.sha === localSha));
const upd = await api('PATCH', '/repos/' + REPO + '/git/refs/heads/main', { sha: commit.sha, force: false });
console.log('ref updated -> ' + upd.object.sha);
const back = await api('GET', '/repos/' + REPO + '/git/commits/' + commit.sha);
console.log('verify parent=' + back.parents[0].sha + ' tree=' + back.tree.sha + ' files=' + (back.stats ? back.stats.total : '?'));
console.log('PUSH-API OK remote main=' + commit.sha + ' matchLocal=' + (commit.sha === localSha));