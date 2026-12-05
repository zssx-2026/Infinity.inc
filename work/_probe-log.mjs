// dump package19-inc.log bytes + decodings; sha256 the new inc setup
import fs from 'node:fs';
import crypto from 'node:crypto';
const log = 'work/package19-inc.log';
let b = Buffer.alloc(0);
try { b = fs.readFileSync(log); } catch (e) { console.log('log read err ' + e.message); }
console.log('log bytes=' + b.length);
if (b.length) {
  console.log('log head hex=' + b.subarray(0, 24).toString('hex'));
  for (const [tag, enc] of [['utf8','utf8'], ['utf16le','utf16le']]) {
    try { const s = new TextDecoder(enc, { fatal: false }).decode(b); console.log(tag + '=' + JSON.stringify(s.slice(0, 400))); } catch (e) { console.log(tag + ' ERR ' + e.message); }
  }
}
const exe = 'cpp/release/v1.0pre8/InfinityCloud_1.0.0-pre8_win64_setup.exe';
const h = crypto.createHash('sha256');
let n = 0;
try { const st = fs.statSync(exe); console.log('exe bytes=' + st.size + ' mtime=' + st.mtime.toISOString());
  const fd = fs.openSync(exe, 'r'); const buf = Buffer.alloc(1 << 20); let r;
  while ((r = fs.readSync(fd, buf, 0, buf.length, null)) > 0) { h.update(buf.subarray(0, r)); n += r; }
  fs.closeSync(fd); console.log('exe sha256=' + h.digest('hex') + ' hashed=' + n);
} catch (e) { console.log('exe err ' + e.message); }
const sums = 'cpp/release/v1.0pre8/SHA256SUMS.txt';
try { const t = fs.readFileSync(sums, 'utf8'); console.log('sums bytes=' + Buffer.byteLength(t)); for (const l of t.split(/\r?\n/)) if (l.includes('InfinityCloud')) console.log('sums-old: ' + l); } catch (e) { console.log('sums err ' + e.message); }
