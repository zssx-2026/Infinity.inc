// 通过 GitHub Git Data API 顺序重放 origin/main..HEAD 的提交（github.com:443 被阻断时的推送通道）。
// 远端 SHA 与本地逐字节一致，因为 tree/parents/author/committer/message 全部原样上传。
// 用法：node studio/tools/push-github.mjs
import { spawnSync } from 'node:child_process';

const REPO = 'zssx-2026/Infinity.inc';
const git = (args, opts = {}) => spawnSync('git', args, { encoding: 'buffer', maxBuffer: 256 * 1024 * 1024, ...opts });
const text = (buf) => buf.toString('utf8');
const need = (args, encoding = 'utf8') => {
  const result = git(args, { encoding });
  if (result.status !== 0) {
    console.error(`GIT FAIL ${args.join(' ')}: ${text(result.stderr || '')}`);
    process.exit(1);
  }
  return encoding === 'buffer' ? result.stdout : result.stdout.trim();
};

const credential = spawnSync('git', ['credential', 'fill'], { input: 'protocol=https\nhost=github.com\n\n', encoding: 'utf8' });
const token = (credential.stdout.split(/\r?\n/).find((line) => line.startsWith('password=')) || '').slice(9);
if (!token) { console.error('NO TOKEN'); process.exit(1); }
const headers = { Authorization: `Bearer ${token}`, Accept: 'application/vnd.github+json', 'X-GitHub-Api-Version': '2022-11-28' };

const api = async (method, path, body) => {
  const response = await fetch(`https://api.github.com${path}`, {
    method,
    headers: { ...headers, ...(body ? { 'Content-Type': 'application/json' } : {}) },
    body: body ? JSON.stringify(body) : undefined,
  });
  const json = await response.json().catch(() => ({}));
  if (!response.ok) {
    console.error(`API ${method} ${path} -> ${response.status} ${JSON.stringify(json).slice(0, 300)}`);
    process.exit(1);
  }
  return json;
};
const apiSoft = async (method, path, body) => {
  const response = await fetch(`https://api.github.com${path}`, {
    method,
    headers: { ...headers, ...(body ? { 'Content-Type': 'application/json' } : {}) },
    body: body ? JSON.stringify(body) : undefined,
  });
  return { ok: response.ok, status: response.status, j: await response.json().catch(() => ({})) };
};

function parseCommit(sha) {
  const raw = text(need(['cat-file', 'commit', sha], 'buffer'));
  const split = raw.indexOf('\n\n');
  const headerLines = raw.slice(0, split).split('\n');
  const message = raw.slice(split + 2);
  const parseIdent = (line) => {
    const match = /^(?:author|committer) (.*) <(.*)> (\d+) ([+-]\d{4})$/.exec(line);
    return { name: match[1], email: match[2], epoch: Number(match[3]), tz: match[4] };
  };
  const author = parseIdent(headerLines.find((line) => line.startsWith('author ')));
  const committer = parseIdent(headerLines.find((line) => line.startsWith('committer ')));
  const toIso = ({ epoch, tz }) => {
    const sign = tz.startsWith('-') ? -1 : 1;
    const offsetMinutes = sign * (Number(tz.slice(1, 3)) * 60 + Number(tz.slice(3, 5)));
    const date = new Date((epoch + offsetMinutes * 60) * 1000);
    return `${date.toISOString().slice(0, 19)}${tz.slice(0, 3)}:${tz.slice(3)}`;
  };
  return { message, author, committer, toIso };
}

const localHead = need(['rev-parse', 'HEAD']);
const localTree = need(['rev-parse', 'HEAD^{tree}']);
const ref = await api('GET', `/repos/${REPO}/git/ref/heads/main`);
let remoteSha = ref.object.sha;
git(['update-ref', 'refs/remotes/origin/main', remoteSha]);
const commits = need(['rev-list', '--reverse', `${remoteSha}..${localHead}`]).split('\n').filter(Boolean);
let remoteTree = (await api('GET', `/repos/${REPO}/git/commits/${remoteSha}`)).tree.sha;
console.log(`remote=${remoteSha} local=${localHead} commits=${commits.length}`);
if (remoteSha === localHead) { console.log('ALREADY UP TO DATE'); process.exit(0); }

for (const sha of commits) {
  const parent = need(['rev-parse', `${sha}^`]);
  if (parent !== remoteSha) { console.error(`ABORT: chain mismatch at ${sha}`); process.exit(2); }
  const changed = need(['diff', '--name-status', '--no-renames', `${parent}..${sha}`]).split('\n').filter(Boolean);
  const entries = [];
  for (const line of changed) {
    const [status, ...rest] = line.split('\t');
    const filePath = rest.join('\t');
    if (status === 'D') { entries.push({ path: filePath, mode: '100644', type: 'blob', sha: null }); continue; }
    const mode = need(['ls-tree', sha, '--', filePath]).split(' ')[0];
    const content = need(['cat-file', 'blob', `${sha}:${filePath}`], 'buffer');
    const blob = await api('POST', `/repos/${REPO}/git/blobs`, { content: content.toString('base64'), encoding: 'base64' });
    entries.push({ path: filePath, mode, type: 'blob', sha: blob.sha });
  }
  console.log(`  ${sha.slice(0, 8)} ${need(['log', '-1', '--format=%s', sha]).slice(0, 60)}`);
  let tree = (await apiSoft('POST', `/repos/${REPO}/git/trees`, { base_tree: remoteTree, tree: entries })).j;
  if (!tree.sha) {
    const full = need(['ls-tree', '-r', sha]).split('\n').filter(Boolean).map((line) => {
      const match = /^([0-9]+) blob ([0-9a-f]+)\t(.*)$/.exec(line);
      return { path: match[3], mode: match[1], type: 'blob', sha: match[2] };
    });
    tree = await api('POST', `/repos/${REPO}/git/trees`, { tree: full });
  }
  const meta = parseCommit(sha);
  const commit = await api('POST', `/repos/${REPO}/git/commits`, {
    message: meta.message,
    tree: tree.sha,
    parents: [remoteSha],
    author: { name: meta.author.name, email: meta.author.email, date: meta.toIso(meta.author) },
    committer: { name: meta.committer.name, email: meta.committer.email, date: meta.toIso(meta.committer) },
  });
  await api('PATCH', `/repos/${REPO}/git/refs/heads/main`, { sha: commit.sha, force: false });
  remoteSha = commit.sha;
  remoteTree = tree.sha;
  console.log(`${sha.slice(0, 8)} -> ${commit.sha.slice(0, 8)} ${commit.sha === sha ? 'IDENTICAL' : 'REWRITTEN'} files=${entries.length}`);
}

const final = await api('GET', `/repos/${REPO}/git/ref/heads/main`);
console.log(`remote head=${final.object.sha} local=${localHead} tree-match=${remoteTree === localTree}`);
if (final.object.sha !== localHead) { console.error('SHA MISMATCH'); process.exit(3); }
git(['update-ref', 'refs/remotes/origin/main', localHead]);
console.log('PUSH-COMPLETE');
