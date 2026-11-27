/*
 * downloads.js - the InfinityViewer download manager (IDM-style engine).
 *
 * The browser half of InfinityViewer hands every download to this engine
 * instead of letting Chromium stream it: one URL becomes N byte-range
 * requests written straight into their offsets in a single file, so a slow
 * or stalled connection only costs its own segment. Pausing keeps the bytes
 * already on disk, resuming continues each segment where it stopped, and the
 * unfinished list is written to disk so a restart can pick it up.
 *
 * Everything here is plain Node: no Electron, no network stack of its own
 * beyond node:http/https. main.js owns the window and only forwards frames.
 */
'use strict';

const fs = require('node:fs');
const path = require('node:path');
const http = require('node:http');
const https = require('node:https');
const { URL } = require('node:url');

const UA = 'InfinityViewer/1.0 (download manager)';
const MAX_REDIRECTS = 6;
const TICK_MS = 500;

function nowIso() { return new Date().toISOString(); }

/* A file name a Windows volume will accept, taken from the URL or from the
 * server's own Content-Disposition. Nothing else from the response is trusted. */
function safeName(raw, fallback) {
  let name = String(raw || '').replace(/^.*[\\/]/, '');
  try { name = decodeURIComponent(name); } catch (e) { }
  name = name.replace(/[<>:"/\\|?*\u0000-\u001f]/g, '_').replace(/[. ]+$/, '');
  if (!name || name === '.' || name === '..') name = fallback || 'download.bin';
  return name.slice(0, 180);
}

function nameFromDisposition(header) {
  if (!header) return null;
  const star = /filename\*\s*=\s*UTF-8''([^;]+)/i.exec(header);
  if (star) { try { return decodeURIComponent(star[1].trim()); } catch (e) { } }
  const plain = /filename\s*=\s*"?([^";]+)"?/i.exec(header);
  return plain ? plain[1].trim() : null;
}

function request(url, options, redirects) {
  const u = new URL(url);
  const mod = u.protocol === 'https:' ? https : u.protocol === 'http:' ? http : null;
  if (!mod) return Promise.reject(new Error('unsupported scheme: ' + u.protocol));
  const opts = {
    method: (options && options.method) || 'GET',
    protocol: u.protocol,
    hostname: u.hostname,
    port: u.port || undefined,
    path: u.pathname + u.search,
    headers: Object.assign({ 'user-agent': UA, 'accept-encoding': 'identity' }, (options && options.headers) || {})
  };
  return new Promise(function (resolve, reject) {
    const req = mod.request(opts, function (res) {
      const status = res.statusCode || 0;
      if (status >= 300 && status < 400 && res.headers.location) {
        res.resume();
        const hop = (redirects || 0) + 1;
        if (hop > MAX_REDIRECTS) { reject(new Error('too many redirects')); return; }
        const next = new URL(res.headers.location, url).toString();
        resolve(request(next, options, hop));
        return;
      }
      resolve({ res: res, status: status, url: url });
    });
    req.on('error', reject);
    req.setTimeout(30000, function () { req.destroy(new Error('timeout')); });
    if (options && options.body) req.write(options.body);
    req.end();
  });
}

function head(url) {
  return request(url, { method: 'HEAD' }).then(function (r) {
    r.res.resume();
    if (r.status >= 400) return request(url, { method: 'GET', headers: { range: 'bytes=0-0' } }).then(function (g) {
      const h = g.res.headers; g.res.resume();
      return { headers: h, status: g.status, url: g.url };
    });
    return { headers: r.res.headers, status: r.status, url: r.url };
  });
}

class DownloadManager {
  constructor(opts) {
    this.dir = opts.dir;
    this.stateFile = opts.stateFile;
    this.connections = Math.max(1, opts.connections || 8);
    this.concurrency = Math.max(1, opts.concurrency || 3);
    this.onEvent = opts.onEvent || function () { };
    this.items = [];
    this.seq = 0;
    this.timer = null;
    this.lastBytes = 0;
    this.lastAt = 0;
    this.load();
  }

  /* ---------- persistence ---------- */

  load() {
    try {
      const raw = fs.readFileSync(this.stateFile, 'utf8');
      const list = JSON.parse(raw);
      if (Array.isArray(list)) {
        this.items = list.map(function (it) {
          it.status = it.status === 'done' ? 'done' : (it.status === 'canceled' ? 'canceled' : 'paused');
          it.speed = 0; it.eta = null;
          return it;
        });
        this.seq = this.items.reduce(function (m, it) { return Math.max(m, it.seq || 0); }, 0);
      }
    } catch (e) { this.items = []; }
  }

  save() {
    try {
      fs.mkdirSync(path.dirname(this.stateFile), { recursive: true });
      const list = this.items.map(function (it) {
        return {
          id: it.id, seq: it.seq, url: it.url, name: it.name, file: it.file,
          total: it.total, received: it.received, status: it.status,
          segments: it.segments, error: it.error, createdAt: it.createdAt
        };
      });
      fs.writeFileSync(this.stateFile, JSON.stringify(list, null, 1), 'utf8');
    } catch (e) { }
  }

  /* ---------- snapshot ---------- */

  snapshot() {
    return {
      dir: this.dir,
      items: this.items.map(function (it) {
        return {
          id: it.id, url: it.url, name: it.name, file: it.file,
          total: it.total, received: it.received, status: it.status,
          speed: Math.round(it.speed || 0), eta: it.eta,
          error: it.error || null, createdAt: it.createdAt,
          connections: it.segments ? it.segments.length : (it.chunks || 1),
          parts: it.segments ? it.segments.filter(function (s) { return s.done; }).length : 0
        };
      })
    };
  }

  emit() {
    try { this.onEvent(this.snapshot()); } catch (e) { }
  }

  tick() {
    const now = Date.now();
    const total = this.items.reduce(function (n, it) { return n + (it.status === 'running' ? it.received : 0); }, 0);
    if (this.lastAt) {
      const dt = (now - this.lastAt) / 1000;
      const delta = total - this.lastBytes;
      const rate = dt > 0 ? Math.max(0, delta) / dt : 0;
      this.items.forEach(function (it) {
        if (it.status === 'running') {
          it.speed = rate;
          const left = it.total ? it.total - it.received : 0;
          it.eta = it.total && rate > 0 ? Math.round(left / rate) : null;
        } else { it.speed = 0; it.eta = null; }
      });
    }
    this.lastBytes = total;
    this.lastAt = now;
    this.emit();
    if (!this.items.some(function (it) { return it.status === 'running'; })) {
      this.stopTimer();
    }
  }

  startTimer() {
    if (this.timer) return;
    const self = this;
    this.lastAt = 0;
    this.timer = setInterval(function () { self.tick(); }, TICK_MS);
    if (this.timer.unref) this.timer.unref();
  }

  stopTimer() {
    if (this.timer) { clearInterval(this.timer); this.timer = null; }
    this.emit();
  }

  /* ---------- queue ---------- */

  start(url, name) {
    let parsed;
    try { parsed = new URL(url); } catch (e) { throw new Error('无效的下载地址'); }
    if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') throw new Error('只支持 http(s) 下载');
    const id = 'd' + Date.now().toString(36) + (++this.seq);
    const fallback = safeName(parsed.pathname, 'download.bin');
    const item = {
      id: id, seq: this.seq, url: parsed.toString(),
      name: safeName(name || fallback, fallback),
      file: null, total: 0, received: 0, status: 'queued',
      segments: null, error: null, createdAt: nowIso(), speed: 0, eta: null
    };
    this.items.unshift(item);
    this.save();
    this.emit();
    this.pump();
    return item.id;
  }

  find(id) { return this.items.filter(function (it) { return it.id === id; })[0] || null; }

  pump() {
    const active = this.items.filter(function (it) { return it.status === 'running'; }).length;
    let free = this.concurrency - active;
    if (free <= 0) return;
    const self = this;
    this.items.slice().reverse().forEach(function (it) {
      if (free > 0 && it.status === 'queued') { free--; self.run(it); }
    });
  }

  pause(id) {
    const it = this.find(id);
    if (!it || (it.status !== 'running' && it.status !== 'queued')) return false;
    it.status = 'paused';
    this.abort(it);
    this.save(); this.emit(); this.pump();
    return true;
  }

  resume(id) {
    const it = this.find(id);
    if (!it || it.status === 'running' || it.status === 'done') return false;
    it.status = 'queued'; it.error = null;
    this.save(); this.emit(); this.pump();
    return true;
  }

  cancel(id) {
    const it = this.find(id);
    if (!it) return false;
    it.status = 'canceled';
    this.abort(it);
    try { if (it.file) fs.unlinkSync(it.file); } catch (e) { }
    this.save(); this.emit(); this.pump();
    return true;
  }

  remove(id) {
    const it = this.find(id);
    if (!it) return false;
    if (it.status === 'running') { it.status = 'canceled'; this.abort(it); }
    this.items = this.items.filter(function (x) { return x.id !== id; });
    this.save(); this.emit();
    return true;
  }

  clearDone() {
    const self = this;
    this.items = this.items.filter(function (it) { return it.status !== 'done' && it.status !== 'canceled'; });
    self.save(); self.emit();
    return true;
  }

  abort(it) {
    it._gen = (it._gen || 0) + 1;
    it._active = 0;
    if (it.segments) it.segments.forEach(function (s) { s._inflight = false; });
    if (it._reqs) {
      it._reqs.forEach(function (r) { try { r.destroy(); } catch (e) { } });
      it._reqs = [];
    }
    if (it._fd != null) { try { fs.closeSync(it._fd); } catch (e) { } it._fd = null; }
  }

  /* ---------- the engine ---------- */

  run(it) {
    const self = this;
    it._gen = (it._gen || 0) + 1;
    it.status = 'running';
    it.error = null;
    this.startTimer();
    this.emit();

    const proceed = function (meta) {
      if (it.status !== 'running') return;
      const headers = meta.headers || {};
      const len = parseInt(headers['content-length'], 10);
      const total = isFinite(len) && len > 0 ? len : 0;
      const declared = /bytes/i.test(String(headers['accept-ranges'] || ''));
      it.total = total;
      it.url = meta.url || it.url;
      if (!it.name || it.name === 'download.bin') {
        it.name = safeName(nameFromDisposition(headers['content-disposition']) || it.name, 'download.bin');
      }
      /* A resumed item keeps the file its earlier bytes already live in;
       * picking a fresh name here would strand the partial download and
       * start a second copy beside it. */
      it.file = it.file || self.uniquePath(it.name);
      /* A ranged server and a known size get the parallel path; anything else
       * is streamed once, which is still resumable at the byte level. */
      const begin = function (ranges) {
        if (it.status !== 'running') return;
        if (ranges && total > 256 * 1024) self.segmented(it, meta.url, total);
        else self.single(it, meta.url);
      };
      if (declared) { begin(true); return; }
      self.probeRange(meta.url).then(begin).catch(function () { begin(false); });
    };

    head(it.url).then(proceed).catch(function (err) {
      /* Some servers reject HEAD; fall back to a plain GET and read the
       * headers from it. */
      request(it.url, { method: 'GET', headers: { range: 'bytes=0-0' } }).then(function (r) {
        const meta = { headers: r.res.headers, url: r.url };
        r.res.resume();
        proceed(meta);
      }).catch(function (e2) {
        it.status = 'error';
        it.error = String((e2 && e2.message) || e2);
        self.save(); self.emit(); self.pump();
      });
    });
  }

  /* Ask for a single byte: 206 means the server honours Range even when its
   * HEAD reply did not say so, 200 means the parallel plan would corrupt the
   * file and must not be used. */
  probeRange(url) {
    return request(url, { headers: { range: 'bytes=0-0' } }).then(function (r) {
      r.res.resume();
      return r.status === 206;
    });
  }

  /* A server answered a ranged request with the whole file. Anything already
   * written sits at offsets that body does not respect, so the only safe move
   * is to start the file over on one connection. */
  restartSingle(it, url, why) {
    if (it._reqs) { it._reqs.forEach(function (r) { try { r.destroy(); } catch (e) { } }); it._reqs = []; }
    try { if (it._fd != null) { fs.closeSync(it._fd); it._fd = null; } } catch (e) { }
    it.segments = null;
    it.received = 0;
    it._active = 0;
    it.fallback = why || 'single';
    try { if (it.file) fs.writeFileSync(it.file, Buffer.alloc(0)); } catch (e) { }
    this.single(it, url);
  }

  uniquePath(name) {
    const base = path.join(this.dir, name);
    if (!fs.existsSync(base)) return base;
    const ext = path.extname(name);
    const stem = path.basename(name, ext);
    for (let i = 2; i < 500; i++) {
      const p = path.join(this.dir, stem + ' (' + i + ')' + ext);
      if (!fs.existsSync(p)) return p;
    }
    return path.join(this.dir, Date.now() + '-' + name);
  }

  /* Parallel download with IDM's allocation rule: one connection starts on the
   * whole file, and every further connection takes the back half of the
   * largest unfinished run of bytes. The split therefore grows 1 -> 2 -> 4 ...
   * and each segment ends up the size the network actually sustains, instead
   * of an equal division fixed before the first byte arrives. */
  segmented(it, url, total) {
    const self = this;
    const gen = it._gen || 0;
    const MIN_SEG = 256 * 1024;
    const MAX_TRIES = 5;
    if (!it.segments || !it.segments.length) {
      it.segments = [{ start: 0, end: total - 1, pos: 0, done: false }];
    }
    try {
      fs.mkdirSync(path.dirname(it.file), { recursive: true });
      if (it._fd == null) {
        it._fd = fs.openSync(it.file, fs.existsSync(it.file) ? 'r+' : 'w');
        try { fs.ftruncateSync(it._fd, total); } catch (e) { }
      }
    } catch (e) {
      it.status = 'error'; it.error = '无法写入文件：' + e.message;
      this.save(); this.emit(); return;
    }
    it._reqs = it._reqs || [];
    it._active = 0;
    it.fallback = it.fallback || null;
    it.received = it.segments.reduce(function (n2, s) { return n2 + Math.max(0, s.pos - s.start); }, 0);

    const pending = function () {
      return it.segments.filter(function (s) { return !s.done && s.pos <= s.end; });
    };
    const byRemaining = function (a, b) { return (b.end - b.pos) - (a.end - a.pos); };

    const finishIfDone = function () {
      if (it.status !== 'running') return;
      if (!it.segments.every(function (s) { return s.done; })) return;
      try { if (it._fd != null) { fs.closeSync(it._fd); it._fd = null; } } catch (e) { }
      it.status = 'done';
      it.received = total;
      it.speed = 0; it.eta = 0;
      self.save(); self.emit(); self.pump();
    };

    const fail = function (msg) {
      if (it.status !== 'running') return;
      it.status = 'error'; it.error = msg;
      self.abort(it);
      self.save(); self.emit(); self.pump();
    };

    const start = function (seg, tries) {
      if (it.status !== 'running' || (it._gen || 0) !== gen) return;
      seg._inflight = true;
      it._active = (it._active || 0) + 1;
      let settled = false;
      const settle = function (retry) {
        if (settled) return;
        settled = true;
        if ((it._gen || 0) !== gen) return;
        seg._inflight = false;
        it._active = Math.max(0, (it._active || 1) - 1);
        if (it.status !== 'running') return;
        if (retry) {
          if (tries >= MAX_TRIES) { fail('连接重试 ' + MAX_TRIES + ' 次仍失败'); return; }
          setTimeout(function () { start(seg, tries + 1); }, 400 * (tries + 1));
          return;
        }
        pump();
      };
      const from = seg.pos;
      request(url, { headers: { range: 'bytes=' + from + '-' + seg.end } }).then(function (r) {
        if (it.status !== 'running' || (it._gen || 0) !== gen) { r.res.resume(); settle(false); return; }
        if (r.status === 200 && from > 0) {
          /* The server ignored Range. The body starts at offset zero, so
           * writing it here would corrupt every segment but the first. */
          r.res.resume();
          self.restartSingle(it, url, 'range-ignored');
          settle(false);
          return;
        }
        if (r.status !== 206 && r.status !== 200) {
          r.res.resume();
          fail('服务器返回 HTTP ' + r.status);
          settle(false);
          return;
        }
        if (r.status === 206) {
          const cr = /bytes\s+(\d+)-(\d+)\/(\d+|\*)/i.exec(String(r.res.headers['content-range'] || ''));
          /* A 206 that starts somewhere else would shift every following byte
           * in this segment, so treat it as a bad answer and retry. */
          if (cr && Number(cr[1]) !== from) { r.res.resume(); settle(true); return; }
        }
        const body = r.res;
        it._reqs.push(body);
        body.on('data', function (buf) {
          if (it.status !== 'running' || (it._gen || 0) !== gen) { body.destroy(); return; }
          const want = Math.min(buf.length, seg.end - seg.pos + 1);
          if (want > 0) {
            try {
              fs.writeSync(it._fd, buf, 0, want, seg.pos);
            } catch (e) {
              body.destroy();
              fail('写入失败：' + e.message);
              settle(false);
              return;
            }
            seg.pos += want;
            it.received += want;
          }
          if (seg.pos > seg.end) {
            seg.done = true;
            body.destroy();
            finishIfDone();
            settle(false);
          }
        });
        body.on('end', function () {
          if (it.status !== 'running' || (it._gen || 0) !== gen) return;
          if (seg.pos > seg.end) { seg.done = true; finishIfDone(); settle(false); }
          else settle(true);
        });
        body.on('error', function () { settle(true); });
      }).catch(function () { settle(true); });
    };

    const pump = function () {
      if (it.status !== 'running' || !it.segments || (it._gen || 0) !== gen) return;
      while (it._active < self.connections) {
        const list = pending();
        if (!list.length) break;
        const idle = list.filter(function (s) { return !s._inflight; }).sort(byRemaining);
        if (idle.length) { start(idle[0], 0); continue; }
        if (it.segments.length >= self.connections) break;
        /* Every open run is already owned by a connection: give the new one
         * the back half of the biggest, which is what makes the segment sizes
         * follow the real speed instead of a pre-computed average. */
        const big = list.slice().sort(byRemaining)[0];
        const remain = big.end - big.pos + 1;
        if (remain < MIN_SEG * 2) break;
        const mid = big.pos + Math.floor(remain / 2);
        const tail = { start: mid, end: big.end, pos: mid, done: false };
        big.end = mid - 1;
        it.segments.push(tail);
        it.chunks = Math.max(it.chunks || 1, it.segments.length);
        start(tail, 0);
      }
    };

    it.chunks = it.segments.length;
    pump();
  }

  single(it, url) {
    const self = this;
    try {
      fs.mkdirSync(path.dirname(it.file), { recursive: true });
      if (it._fd == null) it._fd = fs.openSync(it.file, fs.existsSync(it.file) ? 'r+' : 'w');
    } catch (e) {
      it.status = 'error'; it.error = '无法写入文件：' + e.message; this.save(); this.emit(); return;
    }
    it.segments = null;
    it._reqs = it._reqs || [];
    const from = it.received || 0;
    const headers = from > 0 ? { range: 'bytes=' + from + '-' } : {};
    request(url, { headers: headers }).then(function (r) {
      if (r.status >= 400) {
        r.res.resume();
        it.status = 'error'; it.error = '服务器返回 HTTP ' + r.status;
        self.save(); self.emit(); return;
      }
      const body = r.res;
      it._reqs.push(body);
      body.on('data', function (buf) {
        if (it.status !== 'running') { body.destroy(); return; }
        try { fs.writeSync(it._fd, buf, 0, buf.length, it.received); } catch (e) {
          it.status = 'error'; it.error = '写入失败：' + e.message; body.destroy();
          self.save(); self.emit(); return;
        }
        it.received += buf.length;
      });
      body.on('end', function () {
        if (it.status !== 'running') return;
        try { if (it._fd != null) { fs.closeSync(it._fd); it._fd = null; } } catch (e) { }
        it.status = 'done';
        if (!it.total) it.total = it.received;
        self.save(); self.emit(); self.pump();
      });
      body.on('error', function (e) {
        if (it.status !== 'running') return;
        it.status = 'error'; it.error = String(e.message || e); self.save(); self.emit();
      });
    }).catch(function (e) {
      it.status = 'error'; it.error = String(e.message || e); self.save(); self.emit();
    });
  }
}

module.exports = { DownloadManager: DownloadManager };
