/*
 * publish-portable.mjs - put the portable zips and the hash manifest on the
 * release next to the setups.
 *
 *   node tools/publish-portable.mjs [--tag v1.0.0-pre8] [--dry-run]
 *
 * Uploads every *_portable.zip under cpp/release/<release>/portable/ plus
 * SHA256SUMS.txt. Same contract as tools/publish-electron.mjs: the token comes
 * from GH_TOKEN (never printed, never written), an asset of the same name is
 * replaced rather than duplicated so a rebuild converges, and the body streams
 * from disk - a 125 MiB zip must never need one contiguous allocation.
 */
import fs from 'node:fs';
import path from 'node:path';
import https from 'node:https';

const ROOT = process.cwd();
const OWNER = 'zssx-2026';
const REPO = 'Infinity-Studio';
const RELEASE = process.env.INC_RELEASE || 'v1.0pre8';
const DIR = path.join(ROOT, 'cpp', 'release', RELEASE);

const args = process.argv.slice(2);
const dry = args.indexOf('--dry-run') >= 0;
const tagArg = args.indexOf('--tag');
const tag = tagArg > 0 && args[tagArg + 1] ? args[tagArg + 1] : 'v1.0.0-pre8';
const token = String(process.env.GH_TOKEN || '').trim();
if (!token && !dry) { console.log('NO TOKEN (set GH_TOKEN)'); process.exit(1); }

const files = [];
const portDir = path.join(DIR, 'portable');
if (fs.existsSync(portDir)) {
  for (const f of fs.readdirSync(portDir).sort()) {
    if (f.endsWith('.zip')) files.push(path.join(portDir, f));
  }
}
files.push(path.join(DIR, 'SHA256SUMS.txt'));
for (const f of files) { if (!fs.existsSync(f)) { console.log('missing ' + path.relative(ROOT, f)); process.exit(3); } }

const headers = {
  accept: 'application/vnd.github+json',
  'user-agent': 'infinity-portable-publisher',
  authorization: 'Bearer ' + token,
  'x-github-api-version': '2022-11-28'
};

async function call(method, url, body) {
  const init = { method: method, headers: Object.assign({}, headers) };
  if (body !== undefined) {
    init.headers['content-type'] = 'application/json';
    init.body = JSON.stringify(body);
  }
  const res = await fetch(url, init);
  const text = await res.text();
  let data = null;
  try { data = text ? JSON.parse(text) : null; } catch (e) { data = { raw: text }; }
  return { status: res.status, data: data };
}

/* Stream the asset instead of reading it into a Buffer: an 80 MiB setup read
 * whole needs 80 MiB of contiguous memory, and on a loaded machine that is
 * exactly the allocation that fails with "Failed to allocate memory". It also
 * has to go out through https.request rather than fetch: the uploads host
 * rejects a chunked body with "Bad Content-Length", so the length is declared
 * up front and the file is piped into the request. */
function uploadStream(target, file, size) {
  return new Promise(function (resolve, reject) {
    const url = new URL(target);
    const req = https.request({
      method: 'POST',
      hostname: url.hostname,
      path: url.pathname + url.search,
      headers: Object.assign({}, headers, {
        'content-type': 'application/octet-stream',
        'content-length': String(size)
      })
    }, function (res) {
      const chunks = [];
      res.on('data', function (chunk) { chunks.push(chunk); });
      res.on('end', function () { resolve({ status: res.statusCode, text: Buffer.concat(chunks).toString('utf8') }); });
    });
    req.on('error', reject);
    req.setTimeout(600000, function () { req.destroy(new Error('upload timeout')); });
    const stream = fs.createReadStream(file, { highWaterMark: 256 * 1024 });
    stream.on('error', reject);
    stream.pipe(req);
  });
}

async function main() {
  const repoUrl = 'https://api.github.com/repos/' + OWNER + '/' + REPO;
  if (dry) {
    const rel = await call('GET', repoUrl + '/releases/tags/' + tag);
    console.log('release status=' + rel.status + (rel.status === 200 ? ' id=' + rel.data.id : ''));
    if (rel.status === 200) {
      console.log('assets ' + (rel.data.assets || []).map(function (a) { return a.name + ':' + a.size; }).join(', '));
    }
    console.log('would upload ' + files.map(function (f) { return path.basename(f) + ':' + fs.statSync(f).size; }).join(', '));
    return;
  }
  const relGet = await call('GET', repoUrl + '/releases/tags/' + tag);
  if (relGet.status !== 200) { console.log('release lookup failed ' + relGet.status); process.exit(5); }
  const release = relGet.data;
  let count = 0;
  for (const file of files) {
    const size = fs.statSync(file).size;
    const name = path.basename(file);
    console.log('asset ' + name + ' (' + size + ' B)');
    for (const asset of release.assets || []) {
      if (asset.name === name) {
        const del = await call('DELETE', repoUrl + '/releases/assets/' + asset.id);
        console.log('removed old asset id=' + asset.id + ' status=' + del.status);
      }
    }
    const uploadUrl = 'https://uploads.github.com/repos/' + OWNER + '/' + REPO + '/releases/' + release.id + '/assets?name=' + encodeURIComponent(name);
    const res = await uploadStream(uploadUrl, file, size);
    if (res.status !== 201) { console.log('upload failed ' + res.status + ' ' + res.text.slice(0, 400)); process.exit(6); }
    let up = null;
    try { up = JSON.parse(res.text); } catch (e) { up = {}; }
    console.log('uploaded id=' + up.id + ' size=' + up.size + ' digest=' + (up.digest || ''));
    count++;
  }
  console.log('PORTABLE-PUBLISH-OK count=' + count);
}

main().catch(function (error) {
  console.log('ERROR ' + String((error && error.stack) || error));
  process.exit(9);
});
