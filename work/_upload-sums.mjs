// _upload-sums.mjs - replace SHA256SUMS.txt on the Infinity-Studio pre8 release
// with the local refreshed file. Token via git credential fill (never printed).
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import https from 'node:https';
const r0 = spawnSync('git', ['credential', 'fill'], { input: 'protocol=https\nhost=github.com\n\n', encoding: 'utf8' });
let tok = null;
for (const l of String(r0.stdout || '').split(/\r?\n/)) if (l.startsWith('password=')) tok = l.slice(9).trim();
if (!tok) { console.error('NO TOKEN'); process.exit(2); }
const H = { 'User-Agent': 'sums-push', Authorization: 'Bearer ' + tok, Accept: 'application/vnd.github+json' };
function req(host, method, path, body, extra) {
  return new Promise((res, rej) => {
    const u = new URL('https://' + host + path);
    const r = https.request({ method, hostname: host, path: u.pathname + u.search,
      headers: Object.assign({}, H, extra || {}, { 'Content-Length': body ? Buffer.byteLength(body) : 0 }) },
      (rs) => { const c = []; rs.on('data', (d) => c.push(d)); rs.on('end', () => {
        const t = Buffer.concat(c).toString('utf8'); let j = null; try { j = JSON.parse(t); } catch (e) {}
        if (rs.statusCode < 300) res({ status: rs.statusCode, json: j }); else rej(new Error('HTTP ' + rs.statusCode + ' ' + t.slice(0, 200))); }); });
    r.on('error', rej); if (body) r.write(body); r.end(); });
}
const rel = await req('api.github.com', 'GET', '/repos/zssx-2026/Infinity-Studio/releases/tags/v1.0.0-pre8');
const old = (rel.json.assets || []).find((a) => a.name === 'SHA256SUMS.txt');
if (old) { const d = await req('api.github.com', 'DELETE', '/repos/zssx-2026/Infinity-Studio/releases/assets/' + old.id); console.log('removed old sums status=' + d.status); }
const body = fs.readFileSync('cpp/release/v1.0pre8/SHA256SUMS.txt', 'utf8');
const up = await req('uploads.github.com', 'POST', '/repos/zssx-2026/Infinity-Studio/releases/' + rel.json.id + '/assets?name=SHA256SUMS.txt', body,
  { 'Content-Type': 'application/octet-stream' });
console.log('uploaded SHA256SUMS.txt id=' + up.json.id + ' size=' + up.json.size + ' lines=' + body.trim().split('\n').length);
