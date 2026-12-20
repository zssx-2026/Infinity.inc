// _repack-upload.mjs - upload the rebuilt (installer-cache) signed setups plus
// the refreshed SUMS and release-assets manifest.
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import https from 'node:https';
const r0 = spawnSync('git', ['credential', 'fill'], { input: 'protocol=https\nhost=github.com\n\n', encoding: 'utf8' });
let tok = null;
for (const l of String(r0.stdout || '').split(/\r?\n/)) if (l.startsWith('password=')) tok = l.slice(9).trim();
if (!tok) { console.error('NO TOKEN'); process.exit(2); }
const H = { 'User-Agent': 'repack-push', Authorization: 'Bearer ' + tok, Accept: 'application/vnd.github+json' };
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
        if (rs.statusCode < 300) res(j); else rej(new Error('HTTP ' + rs.statusCode + ' ' + t.slice(0, 150))); }); });
    r.on('error', rej); r.write(buf); r.end(); });
}
const JOBS = [
  { repo: 'Infinity-Studio', tag: 'v1.0.0-pre8', name: 'InfinityStudio_1.0.0-pre8_win64_setup.exe', path: 'cpp/release/v1.0pre8/InfinityStudio_1.0.0-pre8_win64_setup.exe' },
  { repo: 'Infinity-Studio', tag: 'v1.0.0-pre8', name: 'SHA256SUMS.txt', path: 'cpp/release/v1.0pre8/SHA256SUMS.txt' },
  { repo: 'Infinity-Studio', tag: 'v1.0.0-pre8', name: 'release-assets.json', path: 'cpp/release/v1.0pre8/release-assets.json' },
  { repo: 'Infinity-Server', tag: 'v1.0.0-pre8', name: 'InfinityServer_1.0.0-pre8_win64_setup.exe', path: 'cpp/release/v1.0pre8/InfinityServer_1.0.0-pre8_win64_setup.exe' }
];
for (const job of JOBS) {
  const rel = await api('GET', '/repos/zssx-2026/' + job.repo + '/releases/tags/' + job.tag);
  if (rel.status >= 300) { console.log('RELEASE LOOKUP FAILED ' + job.repo + ' ' + rel.status); process.exit(1); }
  const old = (rel.json.assets || []).find((a) => a.name === job.name);
  if (old) { const d = await api('DELETE', '/repos/zssx-2026/' + job.repo + '/releases/assets/' + old.id); console.log('removed ' + job.name + ' -> ' + d.status); }
  const buf = fs.readFileSync(job.path);
  let done = null, last = null;
  for (let a = 1; a <= 3 && !done; a++) {
    try { done = await upload('/repos/zssx-2026/' + job.repo + '/releases/' + rel.json.id + '/assets?name=' + encodeURIComponent(job.name), buf); }
    catch (e) { last = e; console.log(job.name + ' attempt ' + a + ' failed: ' + String(e.message).slice(0, 120)); await new Promise((s) => setTimeout(s, 8000)); }
  }
  if (!done) { console.log('GIVE-UP ' + job.name + ' last=' + String(last && last.message).slice(0, 120)); process.exit(1); }
  console.log('UPLOADED ' + job.repo + '/' + job.name + ' id=' + done.id + ' size=' + done.size + ' digest=' + (done.digest || 'none'));
}
console.log('REPACK-UPLOAD DONE');
