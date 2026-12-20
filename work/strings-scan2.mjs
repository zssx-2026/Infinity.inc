import fs from 'node:fs';
const buf = fs.readFileSync(process.argv[2]);
const ascii = [];
let cur = '';
for (let i = 0; i < buf.length; i++) { const c = buf[i]; if (c >= 0x20 && c < 0x7f) cur += String.fromCharCode(c); else { if (cur.length >= 5) ascii.push({ off: i - cur.length, s: cur }); cur = ''; } }
const pats = [/chunk/i, /Software\\\\DownloadManager/i, /MaxConn|NumConn|Connections/i, /thread/i, /retry/i, /timeout/i, /Range:/i, /Content-Length/i, /HEAD /i, /GET /i];
const out = [];
for (const e of ascii) if (pats.some(function (re) { return re.test(e.s); })) out.push(e.off + ' ' + JSON.stringify(e.s).slice(0, 200));
console.log('hits=' + out.length);
console.log(out.slice(0, 140).join('\n'));
