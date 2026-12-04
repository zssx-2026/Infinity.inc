// Prove every cpp/release binary excluded from the bundle exists on a GitHub release.
// Match by file name AND byte size across all candidate repos. Exit 0 only if all found.
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';

const ROOT = process.cwd();
const REPOS = ['Infinity-Cloud','InfinityPackageManager','Infinity-Toolbox','Infinity-Studio','Infinity-Server','Infinity-File-Manager','Infinity-Installer-Manager','Infinity-Games','backup'];

function getToken() {
  const env = process.env.gittoken_zssx_2026_1 || process.env['gittoken_zssx-2026-1'] || process.env['gittoken_zssx-2026_1'];
  if (env) return env;
  const r = spawnSync('git', ['credential', 'fill'], { input: 'protocol=https\nhost=github.com\n\n', encoding: 'utf8' });
  for (const l of String(r.stdout || '').split(/\r?\n/)) if (l.startsWith('password=')) return l.slice('password='.length).trim();
  throw new Error('no token');
}

const token = getToken();
const H = { 'User-Agent': 'rel-verify', 'Authorization': 'Bearer ' + token, 'Accept': 'application/vnd.github+json' };

async function jget(url) {
  const r = await fetch(url, { headers: H });
  if (!r.ok) return { __err: r.status };
  return r.json();
}

// local binaries SKIP_REL would have excluded
const files = [];
(function walk(d, rel) {
  for (const n of fs.readdirSync(d)) {
    const a = path.join(d, n), r = rel ? rel + '/' + n : n;
    const st = fs.lstatSync(a);
    if (st.isDirectory()) walk(a, r);
    else if (st.isFile() && /\.(exe|zip|7z|msi|tar|gz|part)$/i.test(r)) files.push({ rel: r, bytes: st.size });
  }
})(path.join(ROOT, 'cpp', 'release'), 'cpp/release');

let total = 0;
for (const f of files) total += f.bytes;
console.log('local binaries=' + files.length + ' bytes=' + total);

// remote asset index: name -> [sizes]
const idx = new Map();
for (const repo of REPOS) {
  let page = 1, count = 0, errs = 0;
  while (page <= 10 && errs === 0) {
    const rels = await jget('https://api.github.com/repos/zssx-2026/' + repo + '/releases?per_page=100&page=' + page);
    if (rels.__err) { errs = rels.__err; break; }
    if (rels.length === 0) break;
    for (const rel of rels) for (const as of (rel.assets || [])) {
      if (!idx.has(as.name)) idx.set(as.name, []);
      idx.get(as.name).push({ bytes: as.size, repo: repo, tag: rel.tag_name });
      count++;
    }
    if (rels.length < 100) break;
    page++;
  }
  console.log('repo ' + repo + ' releases-page' + page + ' assets+=' + count + (errs ? ' HTTP' + errs : ''));
}

let found = 0, sizeBad = 0;
const misses = [];
for (const f of files) {
  const base = path.basename(f.rel);
  const hits = idx.get(base);
  if (!hits) { misses.push('NO-REMOTE ' + f.rel + ' (' + f.bytes + ' B)'); continue; }
  const m = hits.find(h => h.bytes === f.bytes);
  if (m) { found++; console.log('OK ' + f.rel + ' <- ' + m.repo + '@' + m.tag); }
  else { sizeBad++; misses.push('SIZE-DIFF ' + f.rel + ' local=' + f.bytes + ' remote=' + hits.map(h => h.bytes + '@' + h.repo).join(',')); }
}

for (const m of misses) console.log(m);
console.log('REMOTE-CHECK found=' + found + '/' + files.length + ' sizeBad=' + sizeBad + ' missing=' + (files.length - found - sizeBad));
process.exit(found === files.length ? 0 : 1);