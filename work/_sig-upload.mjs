import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import https from 'node:https';
const r0 = spawnSync('git', ['credential', 'fill'], { input: 'protocol=https\nhost=github.com\n\n', encoding: 'utf8' });
let tok = null;
for (const l of String(r0.stdout || '').split(/\r?\n/)) if (l.startsWith('password=')) tok = l.slice(9).trim();
if (!tok) { console.error('NO TOKEN'); process.exit(2); }
const H = { 'User-Agent': 'sig-push', Authorization: 'Bearer ' + tok, Accept: 'application/vnd.github+json' };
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
        if (rs.statusCode < 300) res(j); else rej(new Error('HTTP ' + rs.statusCode)); }); });
    r.on('error', rej); r.write(buf); r.end(); });
}
const rel = await api('GET', '/repos/zssx-2026/Infinity-Studio/releases/tags/v1.0.0-pre8');
if (rel.status >= 300) { console.log('RELEASE LOOKUP FAILED ' + rel.status); process.exit(1); }
const old = (rel.json.assets || []).find((a) => a.name === 'SHA256SUMS.txt.sig');
if (old) { const d = await api('DELETE', '/repos/zssx-2026/Infinity-Studio/releases/assets/' + old.id); console.log('removed old sig -> ' + d.status); }
const buf = fs.readFileSync('cpp/release/v1.0pre8/SHA256SUMS.txt.sig');
const done = await upload('/repos/zssx-2026/Infinity-Studio/releases/' + rel.json.id + '/assets?name=SHA256SUMS.txt.sig', buf);
console.log('UPLOADED SHA256SUMS.txt.sig id=' + done.id + ' size=' + done.size + ' digest=' + (done.digest || 'none'));
console.log('SIG-UPLOAD DONE');
