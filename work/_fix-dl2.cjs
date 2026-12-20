
const fs = require('node:fs');
let p = 'work/probe-downloads.ps1';
let s = fs.readFileSync(p, 'utf8');
s = s.replace("Chk 'bytes-on-disk' ($st.diskBytes -gt 0 -and $st.diskBytes -le $st.received) ('disk=' + $st.diskBytes + ' received=' + $st.received)",
  "Chk 'bytes-on-disk' ($st.diskBytes -ge $st.received -and $st.diskBytes -gt 0) ('disk=' + $st.diskBytes + ' received=' + $st.received + ' preallocated=' + ($st.diskBytes -eq $st.total))");
fs.writeFileSync(p, s, 'utf8');
p = 'shell/verify-contract.mjs';
s = fs.readFileSync(p, 'utf8');
s = s.replace("ok(dlPs1.indexOf('bytes-on-disk') >= 0 && dlPs1.indexOf('pause-stops-bytes') >= 0, 'the script asserts bytes exist and then stop');",
  "ok(dlPs1.indexOf('bytes-on-disk') >= 0 && dlPs1.indexOf('pause-stops-bytes') >= 0, 'the script asserts the file exists and then stops growing');");
fs.writeFileSync(p, s, 'utf8');
console.log('ok');
