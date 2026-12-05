// _upload-pre8-all.mjs - upload the rebuilt signed setups and the refreshed
// SUMS chain to their release repos. v1.0.0-pre8 is the active tag, so an
// asset that already exists and differs is replaced in place (m16716: releases
// of later versions never touch an earlier tag; inside the active tag a bad
// artifact may be swapped and the SUMS/catalog must move with it).
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import https from 'node:https';
const r0 = spawnSync('git', ['credential', 'fill'], { input: 'protocol=https\nhost=github.com\n\n', encoding: 'utf8' });
let tok = null;
for (const l of String(r0.stdout || '').split(/\r?\n/)) if (l.startsWith('password=')) tok = l.slice(9).trim();
if (!tok) { console.error('NO TOKEN'); process.exit(2); }
const H = { 'User-Agent': 'pre8-all-push', Authorization: 'Bearer ' + tok, Accept: 'application/vnd.github+json' };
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
  { repo: 'Infinity-Studio', name: 'InfinityCloud_1.0.0-pre8_win32-arm64_portable.zip', path: 'cpp/release/v1.0pre8/portable/InfinityCloud_1.0.0-pre8_win32-arm64_portable.zip' },
  { repo: 'Infinity-Studio', name: 'InfinityCloud_1.0.0-pre8_win32-x64_portable.zip', path: 'cpp/release/v1.0pre8/portable/InfinityCloud_1.0.0-pre8_win32-x64_portable.zip' },
  { repo: 'Infinity-Studio', name: 'InfinityPackageManager_1.0.0-pre8_win32-arm64_portable.zip', path: 'cpp/release/v1.0pre8/portable/InfinityPackageManager_1.0.0-pre8_win32-arm64_portable.zip' },
  { repo: 'Infinity-Studio', name: 'InfinityPackageManager_1.0.0-pre8_win32-x64_portable.zip', path: 'cpp/release/v1.0pre8/portable/InfinityPackageManager_1.0.0-pre8_win32-x64_portable.zip' },
  { repo: 'Infinity-Studio', name: 'InfinityToolbox_1.0.0-pre8_win32-arm64_portable.zip', path: 'cpp/release/v1.0pre8/portable/InfinityToolbox_1.0.0-pre8_win32-arm64_portable.zip' },
  { repo: 'Infinity-Studio', name: 'InfinityToolbox_1.0.0-pre8_win32-x64_portable.zip', path: 'cpp/release/v1.0pre8/portable/InfinityToolbox_1.0.0-pre8_win32-x64_portable.zip' },
  { repo: 'Infinity-Studio', name: 'SHA256SUMS.txt', path: 'cpp/release/v1.0pre8/SHA256SUMS.txt' },
  { repo: 'Infinity-Studio', name: 'SHA256SUMS.txt.sig', path: 'cpp/release/v1.0pre8/SHA256SUMS.txt.sig' },
];
let up = 0, skip = 0, fail = 0;
for (const job of JOBS) {
  try {
    const rel = await api('GET', '/repos/zssx-2026/' + job.repo + '/releases/tags/v1.0.0-pre8');
    if (rel.status >= 300) { console.log('LOOKUP FAIL ' + job.repo + ' ' + rel.status); fail++; continue; }
    const buf = fs.readFileSync(job.path);
    const old = (rel.json.assets || []).find((a) => a.name === job.name);
    if (old && old.size === buf.length) { console.log('SKIP same-size ' + job.repo + '/' + job.name + ' ' + buf.length); skip++; continue; }
    if (old) {
      const d = await api('DELETE', '/repos/zssx-2026/' + job.repo + '/releases/assets/' + old.id);
      console.log('REPLACE old ' + job.name + ' size=' + old.size + ' -> del ' + d.status);
    }
    const done = await upload('/repos/zssx-2026/' + job.repo + '/releases/' + rel.json.id + '/assets?name=' + encodeURIComponent(job.name), buf);
    console.log('UP ' + job.repo + '/' + job.name + ' id=' + done.id + ' size=' + done.size + ' digest=' + (done.digest || 'none'));
    up++;
  } catch (e) { console.log('ERR ' + job.repo + '/' + job.name + ' ' + e.message); fail++; }
}
console.log('UPLOAD-ALL done=' + up + ' skip=' + skip + ' fail=' + fail);
process.exit(fail ? 1 : 0);
