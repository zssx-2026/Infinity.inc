import { spawnSync } from 'node:child_process';
const git = (a) => spawnSync('git', a, { maxBuffer: 64*1024*1024 });
const gitUtf = (a) => spawnSync('git', a, { encoding: 'utf8', maxBuffer: 64*1024*1024 });
const cred = spawnSync('git', ['credential','fill'], { input: 'protocol=https\nhost=github.com\n\n', encoding: 'utf8' });
const token = (cred.stdout.split(/\r?\n/).find(l => l.startsWith('password=')) || '').slice(9);
const REPO = 'zssx-2026/Infinity.inc';
const H = { Authorization: 'Bearer ' + token, Accept: 'application/vnd.github+json', 'X-GitHub-Api-Version': '2022-11-28' };
const api = async (m, p, b) => {
  const r = await fetch('https://api.github.com' + p, { method: m, headers: { ...H, ...(b ? { 'Content-Type': 'application/json' } : {}) }, body: b ? JSON.stringify(b) : undefined });
  const j = await r.json().catch(() => ({}));
  if (!r.ok) { console.error('API ' + m + ' ' + p + ' -> ' + r.status + ' ' + JSON.stringify(j).slice(0,400)); process.exit(1); }
  return j;
};
// committed (LF) bytes via cat-file blob
const paths = ['.gitignore','work/nsis-wizard/license.txt','work/nsis-wizard/skeleton.nsi'];
const entries = [];
for (const p of paths) {
  const sha = gitUtf(['rev-parse', 'HEAD:' + p]).stdout.trim();
  const buf = git(['cat-file', 'blob', sha]).stdout; // Buffer, raw committed bytes
  const b = await api('POST', '/repos/' + REPO + '/git/blobs', { content: buf.toString('base64'), encoding: 'base64' });
  console.log(p + ' committedSha=' + sha + ' uploaded=' + b.sha + (b.sha === sha ? ' OK' : ' MISMATCH!'));
  entries.push({ path: p, mode: '100644', type: 'blob', sha: b.sha });
}
const cur = await api('GET', '/repos/' + REPO + '/git/refs/heads/main');
console.log('remote main now=' + cur.object.sha);
const cc = await api('GET', '/repos/' + REPO + '/git/commits/' + cur.object.sha);
const tree = await api('POST', '/repos/' + REPO + '/git/trees', { base_tree: cc.tree.sha, tree: entries });
console.log('fixed tree=' + tree.sha + (tree.sha === '2a463c0e929ee2953adc51af5c096fba5d641ab8' ? ' == LOCAL HEAD TREE' : ' != LOCAL(2a463c0e)'));
const localTree = gitUtf(['rev-parse','HEAD^{tree}']).stdout.trim();
console.log('local tree=' + localTree);
if (tree.sha !== localTree) { console.error('ABORT tree still mismatched'); process.exit(2); }
const aI = gitUtf(['log','-1','--format=%aI']).stdout.trim();
const cI = gitUtf(['log','-1','--format=%cI']).stdout.trim();
const commit = await api('POST', '/repos/' + REPO + '/git/commits', {
  message: 'pre8: align remote tree with local HEAD (upload committed LF bytes for 3 CRLF-normalized files)',
  tree: tree.sha, parents: [cur.object.sha],
  author: { name: 'zssx', email: 'zssx@users.noreply.github.com', date: aI },
  committer: { name: 'zssx', email: 'zssx@users.noreply.github.com', date: cI }
});
await api('PATCH', '/repos/' + REPO + '/git/refs/heads/main', { sha: commit.sha, force: false });
console.log('remote main -> ' + commit.sha);
console.log('FIX DONE');
