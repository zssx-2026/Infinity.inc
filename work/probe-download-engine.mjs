/* Smoke probe for shell/downloads.js: runs the real engine against a local
 * server in four wire conditions (ranged, range-ignored, dropping, resumed) and
 * checks the bytes on disk, because a downloader that reports "done" while
 * writing the wrong offsets is worse than one that fails loudly. */
import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const { DownloadManager } = require('../shell/downloads.js');

const ROOT = path.resolve('work', 'dl-engine');
const results = [];
function check(name, ok, detail) {
  results.push({ name, ok, detail: detail === undefined ? '' : String(detail) });
  console.log((ok ? 'PASS ' : 'FAIL ') + name + (detail === undefined ? '' : ' :: ' + detail));
}
function pattern(i) { return (i * 17 + 3) & 0xff; }

function makeServer(mode, size) {
  const body = Buffer.allocUnsafe(size);
  for (let i = 0; i < size; i++) body[i] = pattern(i);
  const log = [];
  let drops = 0;
  const server = http.createServer(function (req, res) {
    const rec = { range: String(req.headers.range || ''), status: 0, t: Date.now() };
    log.push(rec);
    if (mode === 'norange') {
      rec.status = 200;
      res.writeHead(200, { 'content-length': String(size), 'content-type': 'application/octet-stream' });
      res.end(body);
      return;
    }
    const m = /^bytes=(\d+)-(\d*)$/.exec(rec.range);
    if (!m) {
      rec.status = 200;
      res.writeHead(200, { 'content-length': String(size), 'accept-ranges': 'bytes' });
      res.end(body);
      return;
    }
    const start = Number(m[1]);
    const end = m[2] === '' ? size - 1 : Math.min(Number(m[2]), size - 1);
    rec.status = 206; rec.start = start;
    res.writeHead(206, {
      'content-range': 'bytes ' + start + '-' + end + '/' + size,
      'content-length': String(end - start + 1),
      'accept-ranges': 'bytes'
    });
    const slice = body.subarray(start, end + 1);
    if (mode === 'slow') {
      let off = 0;
      const step = 16384;
      const tick = setInterval(function () {
        if (off >= slice.length) { clearInterval(tick); try { res.end(); } catch (e) { } return; }
        const n = Math.min(step, slice.length - off);
        try { res.write(slice.subarray(off, off + n)); } catch (e) { clearInterval(tick); }
        off += n;
      }, 100);
      return;
    }
    if (mode === 'drop' && drops < 2 && slice.length > 262144) {
      drops++;
      res.write(slice.subarray(0, 262144));
      setTimeout(function () { try { res.destroy(); } catch (e) { } }, 20);
      return;
    }
    res.end(slice);
  });
  return new Promise(function (resolve) {
    server.listen(0, '127.0.0.1', function () {
      resolve({ port: server.address().port, log, close: function () { return new Promise(function (r) { server.close(r); }); } });
    });
  });
}

function manager(name) {
  const dir = path.join(ROOT, name);
  fs.rmSync(dir, { recursive: true, force: true });
  fs.mkdirSync(dir, { recursive: true });
  return new DownloadManager({
    dir: dir,
    stateFile: path.join(dir, 'state.json'),
    connections: 8,
    concurrency: 1,
    onEvent: function () { }
  });
}

function waitDone(mgr, id, ms) {
  const deadline = Date.now() + ms;
  return new Promise(function (resolve) {
    const tick = function () {
      const it = mgr.find(id);
      if (it && (it.status === 'done' || it.status === 'error' || it.status === 'canceled')) return resolve(it);
      if (Date.now() > deadline) return resolve(it);
      setTimeout(tick, 60);
    };
    tick();
  });
}

function verify(it, size) {
  const buf = fs.readFileSync(it.file);
  if (buf.length !== size) return 'size ' + buf.length + ' != ' + size;
  for (let i = 0; i < size; i++) if (buf[i] !== pattern(i)) return 'byte ' + i + ' is ' + buf[i];
  return '';
}

async function scenarioRange() {
  const size = 8 * 1024 * 1024;
  const srv = await makeServer('range', size);
  const mgr = manager('range');
  const id = mgr.start('http://127.0.0.1:' + srv.port + '/a.bin', 'a.bin');
  const it = await waitDone(mgr, id, 60000);
  check('range-done', it.status === 'done', it.status + ' ' + (it.error || ''));
  check('range-bytes', verify(it, size) === '', verify(it, size));
  const segs = (it.segments || []).length;
  check('range-split', segs > 1, 'segments=' + segs);
  const maxActive = srv.log.length;
  check('range-requests', maxActive >= 2, 'requests=' + maxActive);
  mgr.abort(it);
  await srv.close();
}

async function scenarioNoRange() {
  const size = 3 * 1024 * 1024;
  const srv = await makeServer('norange', size);
  const mgr = manager('norange');
  const id = mgr.start('http://127.0.0.1:' + srv.port + '/b.bin', 'b.bin');
  const it = await waitDone(mgr, id, 60000);
  check('norange-done', it.status === 'done', it.status + ' ' + (it.error || ''));
  check('norange-bytes', verify(it, size) === '', verify(it, size));
  check('norange-no-corruption', it.fallback === undefined || it.fallback === null || it.fallback === 'range-ignored', 'fallback=' + it.fallback);
  mgr.abort(it);
  await srv.close();
}

async function scenarioDrop() {
  const size = 6 * 1024 * 1024;
  const srv = await makeServer('drop', size);
  const mgr = manager('drop');
  const id = mgr.start('http://127.0.0.1:' + srv.port + '/c.bin', 'c.bin');
  const it = await waitDone(mgr, id, 90000);
  check('drop-done', it.status === 'done', it.status + ' ' + (it.error || ''));
  check('drop-bytes', verify(it, size) === '', verify(it, size));
  check('drop-retried', srv.log.length >= 2, 'requests=' + srv.log.length);
  mgr.abort(it);
  await srv.close();
}

async function scenarioResume() {
  const size = 2 * 1024 * 1024;
  const srv = await makeServer('slow', size);
  const mgr = manager('resume');
  const id = mgr.start('http://127.0.0.1:' + srv.port + '/d.bin', 'd.bin');
  await new Promise(function (r) { setTimeout(r, 600); });
  mgr.pause(id);
  const paused = mgr.find(id);
  check('resume-paused', paused.status === 'paused', paused.status);
  const partial = fs.statSync(paused.file).size;
  check('resume-partial-on-disk', partial === size, 'file-bytes=' + partial);
  const before = srv.log.length;
  mgr.resume(id);
  const it = await waitDone(mgr, id, 60000);
  check('resume-done', it.status === 'done', it.status + ' ' + (it.error || ''));
  check('resume-bytes', verify(it, size) === '', verify(it, size));
  const resumed = srv.log.slice(before).filter(function (r) { return r.status === 206 && r.start > 0; }).length;
  check('resume-asked-from-offset', resumed >= 1, 'resumed-ranges=' + resumed);
  mgr.abort(it);
  await srv.close();
}

await scenarioRange();
await scenarioNoRange();
await scenarioDrop();
await scenarioResume();

const pass = results.filter(function (r) { return r.ok; }).length;
console.log('DOWNLOAD-ENGINE-PASS ' + pass + '/' + results.length);
try { fs.rmSync(ROOT, { recursive: true, force: true }); } catch (e) { }
if (pass !== results.length) process.exitCode = 1;
