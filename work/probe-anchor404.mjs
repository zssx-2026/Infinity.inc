// Probe why POST /releases/{id}/assets 404s: read release, try a tiny upload, report raw status/body.
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import https from 'node:https';

const OWNER = 'zssx-2026';
const BACKUP_REPO = 'backup';
const TAG = process.env.BACKUP_TAG || 'workspace-backup-full';

function getToken() {
  const env = process.env.gittoken_zssx_2026_1 || process.env['gittoken_zssx-2026-1'] || process.env['gittoken_zssx-2026_1'];
  if (env) return env;
  const r = spawnSync('git', ['credential', 'fill'], { input: 'protocol=https\nhost=github.com\n\n', encoding: 'utf8' });
  for (const l of String(r.stdout || '').split(/\r?\n/)) if (l.startsWith('password=')) return l.slice('password='.length).trim();
  throw new Error('no token');
}
const TOKEN = getToken();
console.log('token-len=' + TOKEN.length);

// 1) tags GET with headers
async function getWithMeta(u) {
  const r = await fetch(u, { headers: { 'User-Agent': 'probe', 'Authorization': 'Bearer ' + TOKEN, 'Accept': 'application/vnd.github+json' } });
  const txt = await r.text();
  return { status: r.status, remain: r.headers.get('x-ratelimit-remaining'), reset: r.headers.get('x-ratelimit-reset'), body: txt };
}
const url = 'https://api.github.com/repos/' + OWNER + '/' + BACKUP_REPO + '/releases/tags/' + TAG;
const g = await getWithMeta(url);
console.log('GET status=' + g.status + ' remain=' + g.remain + ' body-head=' + g.body.slice(0, 180));
if (g.status !== 200) { console.log('PROBE: release gone, stop'); process.exit(2); }
const rel = JSON.parse(g.body);
console.log('release id=' + rel.id + ' tag=' + rel.tag_name + ' assets=' + (rel.assets || []).length);

// 2) same request() shape as anchor script
function request(method, urlStr, body, extraHeaders) {
  return new Promise((resolve, reject) => {
    const u = new URL(urlStr);
    const req = https.request({ method, hostname: u.hostname, path: u.pathname + u.search,
      headers: Object.assign({ 'User-Agent': 'probe', 'Authorization': 'Bearer ' + TOKEN, 'Content-Length': body ? body.length : 0 }, extraHeaders || {}) },
      (res) => { const chunks = []; res.on('data', (c) => chunks.push(c)); res.on('end', () => {
        const txt = Buffer.concat(chunks).toString('utf8');
        let j = null; try { j = JSON.parse(txt); } catch (e) {}
        resolve({ status: res.statusCode, body: txt.slice(0, 300), json: j });
      }); });
    req.on('error', reject);
    if (body) req.write(body);
    req.end();
  });
}

const probeName = 'anchor-probe-' + Date.now() + '.txt';
const postUrl = 'https://uploads.github.com/repos/' + OWNER + '/' + BACKUP_REPO + '/releases/' + rel.id + '/assets?name=' + encodeURIComponent(probeName);
console.log('POST url-path=' + new URL(postUrl).pathname + ' name=' + probeName);
const body = Buffer.from('probe\n');
const p = await request('POST', postUrl, body, { 'Content-Type': 'application/octet-stream' });
console.log('POST status=' + p.status + ' body=' + p.body);
if (p.status >= 200 && p.status < 300 && p.json && p.json.id) {
  const d = await request('DELETE', 'https://api.github.com/repos/' + OWNER + '/' + BACKUP_REPO + '/releases/assets/' + p.json.id, null, {});
  console.log('DELETE status=' + d.status + ' body=' + d.body);
  console.log('PROBE-OK upload path works');
  process.exit(0);
}
console.log('PROBE-FAIL');
process.exit(1);