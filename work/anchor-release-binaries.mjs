// Anchor every SKIP_REL-excluded cpp/release binary to a GitHub asset (name+bytes).
// Mismatched/missing ones get uploaded to the backup release. Writes
// work/release-binaries-manifest.json so the coverage checker can accept them.
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import https from 'node:https';
import crypto from 'node:crypto';

const ROOT = process.cwd();
const OWNER = 'zssx-2026';
const BACKUP_REPO = 'backup';
const TAG = process.env.BACKUP_TAG || 'workspace-backup-full';
const REPOS = ['Infinity-Cloud','InfinityPackageManager','Infinity-Toolbox','Infinity-Studio','Infinity-Server','Infinity-File-Manager','Infinity-Installer-Manager','Infinity-Games', BACKUP_REPO];

function getToken() {
  const env = process.env.gittoken_zssx_2026_1 || process.env['gittoken_zssx-2026-1'] || process.env['gittoken_zssx-2026_1'];
  if (env) return env;
  const r = spawnSync('git', ['credential', 'fill'], { input: 'protocol=https\nhost=github.com\n\n', encoding: 'utf8' });
  for (const l of String(r.stdout || '').split(/\r?\n/)) if (l.startsWith('password=')) return l.slice('password='.length).trim();
  throw new Error('no token');
}
const TOKEN = getToken();
const H = { 'User-Agent': 'bin-anchor', 'Authorization': 'Bearer ' + TOKEN, 'Accept': 'application/vnd.github+json' };
const jget = async (u) => { const r = await fetch(u, { headers: H }); if (!r.ok) return { __err: r.status }; return r.json(); };

function request(method, urlStr, body, extraHeaders) {
  return new Promise((resolve, reject) => {
    const u = new URL(urlStr);
    const req = https.request({ method, hostname: u.hostname, path: u.pathname + u.search,
      headers: Object.assign({ 'User-Agent': 'bin-anchor', 'Authorization': 'Bearer ' + TOKEN, 'Content-Length': body ? body.length : 0 }, extraHeaders || {}) },
      (res) => { const chunks = []; res.on('data', (c) => chunks.push(c)); res.on('end', () => {
        const txt = Buffer.concat(chunks).toString('utf8');
        let j = null; try { j = JSON.parse(txt); } catch (e) {}
        if (res.statusCode >= 200 && res.statusCode < 300) resolve({ status: res.statusCode, json: j });
        else reject(new Error('HTTP ' + res.statusCode + ' ' + (j && j.message ? j.message : txt.slice(0, 200))));
      }); });
    req.on('error', reject);
    if (body) req.write(body);
    req.end();
  });
}

// local binaries SKIP_REL excluded
const files = [];
(function walk(d, rel) {
  for (const n of fs.readdirSync(d).sort()) {
    const a = path.join(d, n), r = rel ? rel + '/' + n : n;
    const st = fs.lstatSync(a);
    if (st.isDirectory()) walk(a, r);
    else if (st.isFile() && /\.(exe|zip|7z|msi|tar|gz|part)$/i.test(r)) files.push({ rel: r, abs: a, bytes: st.size });
  }
})(path.join(ROOT, 'cpp', 'release'), 'cpp/release');
console.log('local binaries=' + files.length);

// remote asset index
const idx = new Map();
for (const repo of REPOS) {
  let page = 1;
  while (page <= 10) {
    const rels = await jget('https://api.github.com/repos/' + OWNER + '/' + repo + '/releases?per_page=100&page=' + page);
    if (rels.__err) { console.log('WARN ' + repo + ' HTTP' + rels.__err); break; }
    if (rels.length === 0) break;
    for (const rel of rels) for (const as of (rel.assets || [])) {
      if (!idx.has(as.name)) idx.set(as.name, []);
      idx.get(as.name).push({ bytes: as.size, repo: repo, tag: rel.tag_name, id: as.id });
    }
    if (rels.length < 100) break;
    page++;
  }
}
console.log('remote asset names indexed=' + idx.size);

const out = [];
let anchored = 0, uploaded = 0, failed = 0;
for (const f of files) {
  const base = path.basename(f.rel);
  const hits = idx.get(base) || [];
  const m = hits.find(h => h.bytes === f.bytes);
  if (m) {
    anchored++;
    out.push({ path: f.rel, bytes: f.bytes, anchor: { repo: m.repo, tag: m.tag, asset: base, id: m.id } });
    continue;
  }
  // mismatch or missing -> upload this exact local file to the backup release
  const assetName = f.rel.replace(/\//g, '__');
  const rels = await jget('https://api.github.com/repos/' + OWNER + '/' + BACKUP_REPO + '/releases/tags/' + TAG);
  if (rels.__err) { console.log('FAIL release HTTP' + rels.__err); failed++; continue; }
  const existing = (rels.assets || []).find(a => a.name === assetName);
  if (existing) {
    if (existing.size === f.bytes) {
      anchored++; uploaded++;
      out.push({ path: f.rel, bytes: f.bytes, anchor: { repo: BACKUP_REPO, tag: TAG, asset: assetName, id: existing.id } });
      console.log('HAVE ' + assetName + ' ' + f.bytes);
      continue;
    }
    await request('DELETE', 'https://api.github.com/repos/' + OWNER + '/' + BACKUP_REPO + '/releases/assets/' + existing.id, null, {});
    console.log('replaced stale ' + assetName);
  }
  try {
    const body = fs.readFileSync(f.abs);
    const res = await request('POST',
      'https://uploads.github.com/repos/' + OWNER + '/' + BACKUP_REPO + '/releases/' + rels.id + '/assets?name=' + encodeURIComponent(assetName),
      body, { 'Content-Type': 'application/octet-stream' });
    if (!res.json || res.json.size !== f.bytes) throw new Error('size ' + (res.json ? res.json.size : 'nil') + ' != ' + f.bytes);
    uploaded++; anchored++;
    out.push({ path: f.rel, bytes: f.bytes, anchor: { repo: BACKUP_REPO, tag: TAG, asset: assetName, id: res.json.id } });
    console.log('UP ' + assetName + ' ' + f.bytes + ' sha256:' + (res.json.digest || '').replace('sha256:', '').slice(0, 12));
  } catch (e) { failed++; console.log('FAIL ' + f.rel + ' ' + e.message); }
}

// sha256 of each local file for the record
for (const o of out) o.sha256 = crypto.createHash('sha256').update(fs.readFileSync(path.join(ROOT, o.path.replace(/\//g, path.sep)))).digest('hex');

const mf = { format: 'release-binaries/v1', generatedAt: new Date().toISOString(), total: files.length, files: out };
fs.writeFileSync(path.join(ROOT, 'work', 'release-binaries-manifest.json'), JSON.stringify(mf, null, 2));
console.log('RELEASE-BINARIES anchored=' + anchored + ' uploadedNow=' + uploaded + ' total=' + files.length + ' failed=' + failed);
process.exit(failed === 0 && anchored === files.length ? 0 : 1);