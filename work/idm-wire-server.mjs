/* Local wire observer for IDM: serves one big file with Range support and
 * records every request it receives (offset, length, user agent, connection,
 * timestamp) so the segmentation and concurrency of the client can be read off
 * the wire instead of guessed from its UI. */
import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';

const SIZE = Number(process.env.IDM_PROBE_SIZE || 32 * 1024 * 1024);
const OUT = process.env.IDM_PROBE_LOG || path.resolve('work/idm-wire.json');
const NAME = process.env.IDM_PROBE_NAME || 'idm-probe.bin';
const PORT = Number(process.env.IDM_PROBE_PORT || 0);

/* Deterministic bytes: the client must receive the same pattern we serve, so a
 * wrong offset shows up as a checksum mismatch, not just as a wrong length. */
const body = Buffer.allocUnsafe(SIZE);
for (let i = 0; i < SIZE; i++) { body[i] = (i * 31 + 7) & 0xff; }

const log = { size: SIZE, name: NAME, started: Date.now(), requests: [] };
let connSeq = 0;
const live = new Map();

const server = http.createServer(function (req, res) {
  if (req.url === '/__finish') {
    res.writeHead(200, { 'content-type': 'text/plain' });
    res.end('finishing');
    setTimeout(finish, 50);
    return;
  }
  const rec = {
    n: log.requests.length + 1,
    t: Date.now() - log.started,
    method: req.method,
    url: req.url,
    range: String(req.headers.range || ''),
    ua: String(req.headers['user-agent'] || ''),
    conn: String(req.headers.connection || ''),
    accept: String(req.headers.accept || ''),
    encoding: String(req.headers['accept-encoding'] || ''),
    cookie: String(req.headers.cookie || ''),
    referer: String(req.headers.referer || ''),
    ifrange: String(req.headers['if-range'] || '')
  };
  if (req.method === 'HEAD') {
    res.writeHead(200, { 'content-length': String(SIZE), 'accept-ranges': 'bytes', 'content-type': 'application/octet-stream' });
    res.end();
    log.requests.push(rec);
    return;
  }
  const m = /^bytes=(\d*)-(\d*)$/.exec(rec.range.trim());
  if (m) {
    const start = m[1] === '' ? Math.max(0, SIZE - Number(m[2] || 0)) : Number(m[1]);
    const end = m[2] === '' ? SIZE - 1 : Math.min(Number(m[2]), SIZE - 1);
    if (start >= SIZE || end < start) {
      res.writeHead(416, { 'content-range': 'bytes */' + SIZE });
      res.end();
      log.requests.push(rec);
      return;
    }
    rec.start = start;
    rec.end = end;
    rec.len = end - start + 1;
    rec.status = 206;
    res.writeHead(206, {
      'content-range': 'bytes ' + start + '-' + end + '/' + SIZE,
      'content-length': String(end - start + 1),
      'accept-ranges': 'bytes',
      'content-type': 'application/octet-stream'
    });
    const slice = body.subarray(start, end + 1);
    const rate = Number(process.env.IDM_PROBE_RATE || 0);
    const dropAfter = Number(process.env.IDM_PROBE_DROP_AFTER || 0);
    if (!rate && !dropAfter) { res.end(slice); }
    else {
      let off = 0;
      const step = rate ? Math.max(16384, Math.floor(rate / 10)) : slice.length;
      const tick = setInterval(function () {
        if (off >= slice.length) { clearInterval(tick); try { res.end(); } catch (e) { } return; }
        const n = Math.min(step, slice.length - off);
        if (dropAfter && off + n > dropAfter) {
          const cut = Math.max(0, dropAfter - off);
          if (cut) { try { res.write(slice.subarray(off, off + cut)); } catch (e) { } }
          clearInterval(tick);
          rec.dropped = true;
          try { res.destroy(); } catch (e) { }
          return;
        }
        try { res.write(slice.subarray(off, off + n)); } catch (e) { clearInterval(tick); }
        off += n;
      }, 100);
    }
  } else {
    rec.status = 200;
    rec.len = SIZE;
    res.writeHead(200, { 'content-length': String(SIZE), 'accept-ranges': 'bytes', 'content-type': 'application/octet-stream' });
    res.end(body);
  }
  log.requests.push(rec);
});

server.on('connection', function (sock) {
  const id = ++connSeq;
  live.set(id, Date.now());
  sock.on('close', function () { live.delete(id); });
});

function summary() {
  const reqs = log.requests.filter(function (r) { return r.status === 206; });
  const segs = reqs.map(function (r) { return { start: r.start, len: r.len, t: r.t, ua: r.ua }; });
  const lens = segs.map(function (s) { return s.len; }).sort(function (a, b) { return a - b; });
  /* Concurrency: how many range requests were in flight at the same moment,
   * derived from their arrival times in the first window. */
  const first = reqs.length ? reqs[0].t : 0;
  const windowMs = 4000;
  const burst = reqs.filter(function (r) { return r.t - first <= windowMs; }).length;
  return {
    size: SIZE,
    total: log.requests.length,
    rangeRequests: reqs.length,
    headRequests: log.requests.filter(function (r) { return r.method === 'HEAD'; }).length,
    plainRequests: log.requests.filter(function (r) { return r.status === 200; }).length,
    uniqueConnections: connSeq,
    burstFirst4s: burst,
    minSeg: lens.length ? lens[0] : 0,
    maxSeg: lens.length ? lens[lens.length - 1] : 0,
    medianSeg: lens.length ? lens[Math.floor(lens.length / 2)] : 0,
    userAgents: Array.from(new Set(log.requests.map(function (r) { return r.ua; }))).slice(0, 5),
    acceptEncoding: Array.from(new Set(log.requests.map(function (r) { return r.encoding; }))).slice(0, 5),
    segments: segs.slice(0, 64)
  };
}

server.listen(PORT, '127.0.0.1', function () {
  const port = server.address().port;
  fs.mkdirSync(path.dirname(OUT), { recursive: true });
  fs.writeFileSync(OUT, JSON.stringify({ port: port, size: SIZE, name: NAME, state: 'listening' }, null, 2));
  console.log('IDM-WIRE-LISTEN http://127.0.0.1:' + port + '/' + NAME + ' size=' + SIZE);
});

process.on('SIGTERM', finish);
process.on('SIGINT', finish);
function finish() {
  const out = { port: server.address() ? server.address().port : 0, size: SIZE, name: NAME, summary: summary(), requests: log.requests };
  fs.writeFileSync(OUT, JSON.stringify(out, null, 2));
  console.log('IDM-WIRE-WRITTEN ' + OUT + ' requests=' + log.requests.length);
  try { server.close(); } catch (e) { }
  setTimeout(function () { process.exit(0); }, 100);
}
/* A guard so an unattended run cannot hang forever. */
setTimeout(finish, Number(process.env.IDM_PROBE_TIMEOUT || 180000)).unref();
