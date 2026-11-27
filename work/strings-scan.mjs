import fs from 'node:fs';
const p = process.argv[2];
const buf = fs.readFileSync(p);
const ascii = [];
const utf16 = [];
let cur = '';
for (let i = 0; i < buf.length; i++) {
  const c = buf[i];
  if (c >= 0x20 && c < 0x7f) { cur += String.fromCharCode(c); }
  else { if (cur.length >= 5) ascii.push({ off: i - cur.length, s: cur }); cur = ''; }
}
if (cur.length >= 5) ascii.push({ off: buf.length - cur.length, s: cur });
let u = '';
for (let i = 0; i + 1 < buf.length; i += 2) {
  const c = buf[i];
  if (c >= 0x20 && c < 0x7f && buf[i + 1] === 0) u += String.fromCharCode(c);
  else { if (u.length >= 5) utf16.push({ off: i - u.length * 2, s: u }); u = ''; }
}
const pats = [/bytes=/i, /range/i, /accept-encoding/i, /identity/i, /user-agent/i, /byteranges/i, /content-range/i, /multipart/i, /segment/i, /connection:/i, /retry/i, /.tmp/i, /chunk/i, /throttl/i, /proxy/i, /http\/1/i];
function hits(list, kind) {
  const out = [];
  for (const e of list) { if (pats.some(function (re) { return re.test(e.s); })) out.push(kind + ' ' + e.off + ' ' + JSON.stringify(e.s).slice(0, 160)); }
  return out;
}
const all = hits(ascii, 'A').concat(hits(utf16, 'W'));
console.log('total-ascii=' + ascii.length + ' total-utf16=' + utf16.length + ' hits=' + all.length);
console.log(all.slice(0, 120).join('\n'));
