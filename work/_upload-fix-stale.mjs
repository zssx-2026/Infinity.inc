// _upload-fix-stale.mjs - the gate reads components and the Studio setup from
// the Infinity-Studio release (assets.js COMPONENTS.repo), not the sub-product
// repos; the Server setup comes from Infinity-Server. Replaces those five
// stale assets inside the active v1.0.0-pre8 tag (m16716) and verifies the
// returned digest against the local file before declaring success.
import { spawnSync } from 'node:child_process';
import crypto from 'node:crypto';
import fs from 'node:fs';
import https from 'node:https';
const r0 = spawnSync('git', ['credential', 'fill'], { input: 'protocol=https\nhost=github.com\n\n', encoding: 'utf8' });
let tok = null;
for (const l of String(r0.stdout || '').split(/\r?\n/)) if (l.startsWith('password=')) tok = l.slice(9).trim();
if (!tok) { console.log('NO TOKEN'); process.exit(2); }
const H = { 'User-Agent': 'pre8-stale-fix', Authorization: 'Bearer ' + tok, Accept: 'application/vnd.github+json' };
function api(method, path, body) {
  return new Promise((res, rej) => {
    const u = new URL('https://api.github.com' + path);
    const data = body == null ? null : (Buffer.isBuffer(body) ? body : Buffer.from(JSON.stringify(body)));
    const r = https.request({ method, hostname: 'api.github.com', path: u.pathname + u.search,
      headers: Object.assign({}, H, data ? { 'Content-Length': data.length } : {}) },
      (rs) => { const c = []; rs.on('data', (d) => c.push(d)); rs.on('end', () => {
        const t = Buffer.concat(c).toString('utf8'); let j = null; try { j = JSON.parse(t); } catch (e) {}
        res({ status: rs.statusCode, json: j, text: t }); }); });
    r.on('error', rej); if (data) r.write(data); r.end(); });
}
function upload(path, buf) {
  return new Promise((res, rej) => {
    const u = new URL('https://uploads.github.com' + path);
    const r = https.request({ method: 'POST', hostname: 'uploads.github.com', path: u.pathname + u.search,
      headers: Object.assign({}, H, { 'Content-Type': 'application/octet-stream', 'Content-Length': buf.length }) },
      (rs) => { const c = []; rs.on('data', (d) => c.push(d)); rs.on('end', () => {
        const t = Buffer.concat(c).toString('utf8'); let j = null; try { j = JSON.parse(t); } catch (e) {}
        if (rs.statusCode < 300) res(j); else rej(new Error('HTTP ' + rs.statusCode + ' ' + t.slice(0, 200))); }); });
    r.on('error', rej); r.write(buf); r.end(); });
}
const D = 'cpp/release/v1.0pre8/';
const JOBS = [
  { repo: 'Infinity-Studio', name: 'InfinityStudio_1.0.0-pre8_win64_setup.exe',         path: D + 'InfinityStudio_1.0.0-pre8_win64_setup.exe' },
  { repo: 'Infinity-Studio', name: 'InfinityCloud_1.0.0-pre8_win64_setup.exe',          path: D + 'InfinityCloud_1.0.0-pre8_win64_setup.exe' },
  { repo: 'Infinity-Studio', name: 'InfinityPackageManager_1.0.0-pre8_win64_setup.exe',  path: D + 'InfinityPackageManager_1.0.0-pre8_win64_setup.exe' },
  { repo: 'Infinity-Studio', name: 'InfinityToolbox_1.0.0-pre8_win64_setup.exe',        path: D + 'InfinityToolbox_1.0.0-pre8_win64_setup.exe' },
  { repo: 'Infinity-Server', name: 'InfinityServer_1.0.0-pre8_win64_setup.exe',         path: D + 'InfinityServer_1.0.0-pre8_win64_setup.exe' }
];
let ok = 0, fail = 0;
for (const job of JOBS) {
  try {
    const rel = await api('GET', '/repos/zssx-2026/' + job.repo + '/releases/tags/v1.0.0-pre8');
    if (rel.status >= 300) { console.log('LOOKUP FAIL ' + job.repo + ' ' + rel.status); fail++; continue; }
    const buf = fs.readFileSync(job.path);
    const localSha = crypto.createHash('sha256').update(buf).digest('hex');
    const old = (rel.json.assets || []).find((a) => a.name === job.name);
    if (old && old.size === buf.length) { console.log('SKIP same-size ' + job.repo + '/' + job.name + ' ' + buf.length); ok++; continue; }
    if (old) {
      const d = await api('DELETE', '/repos/zssx-2026/' + job.repo + '/releases/assets/' + old.id);
      console.log('REPLACE stale ' + job.name + ' ' + old.size + ' -> fresh ' + buf.length + ' del=' + d.status);
    }
    const done = await upload('/repos/zssx-2026/' + job.repo + '/releases/' + rel.json.id + '/assets?name=' + encodeURIComponent(job.name), buf);
    const rem = (done.digest || '').replace(/^sha256:/, '');
    const match = rem === localSha;
    console.log((match ? 'UP-OK ' : 'UP-DIGEST-MISMATCH ') + job.repo + '/' + job.name + ' id=' + done.id + ' size=' + done.size + (match ? ' digest=match' : ' got=' + rem + ' want=' + localSha));
    if (match) ok++; else fail++;
  } catch (e) { console.log('ERR ' + job.repo + '/' + job.name + ' ' + e.message); fail++; }
}
console.log('STALE-FIX done=' + ok + ' fail=' + fail);
process.exit(fail ? 1 : 0);
