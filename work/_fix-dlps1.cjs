
const fs = require('node:fs');
const p = 'work/probe-downloads.ps1';
let s = fs.readFileSync(p, 'utf8');
const reps = [
  ["Chk 'bytes-on-disk' ($st.startedDiskBytes -gt 0 -and $st.startedDiskBytes -le $st.received) ('disk=' + $st.startedDiskBytes + ' received=' + $st.received)",
   "Chk 'bytes-on-disk' ($st.diskBytes -gt 0 -and $st.diskBytes -le $st.received) ('disk=' + $st.diskBytes + ' received=' + $st.received)"],
  ["Chk 'pause-stops-bytes' ($fz.received -eq $pa.received -and $fz.frozenDiskBytes -eq $pa.pausedDiskBytes) ('paused=' + $pa.received + '/' + $pa.pausedDiskBytes + ' later=' + $fz.received + '/' + $fz.frozenDiskBytes)",
   "Chk 'pause-stops-bytes' ($fz.received -eq $pa.received -and $fz.diskBytes -eq $pa.diskBytes) ('paused=' + $pa.received + '/' + $pa.diskBytes + ' later=' + $fz.received + '/' + $fz.diskBytes)"],
  ["Chk 'cancel-removes-partial' ($cn.canceledDiskExists -eq $false) ('exists=' + $cn.canceledDiskExists + ' file=' + $cn.items[0].file)",
   "Chk 'cancel-removes-partial' ($cn.diskExists -eq $false) ('exists=' + $cn.diskExists + ' file=' + $cn.file)"],
  ["Chk 'small-file-done' ($sm.status -eq 'done' -and $sm.smallDiskBytes -eq $u.smallBytes) ('status=' + $sm.status + ' disk=' + $sm.smallDiskBytes + ' expected=' + $u.smallBytes)",
   "Chk 'small-file-done' ($sm.status -eq 'done' -and $sm.diskBytes -eq $u.smallBytes) ('status=' + $sm.status + ' disk=' + $sm.diskBytes + ' expected=' + $u.smallBytes)"],
  ["Chk 'small-file-hash' ([string]$sm.smallSha -eq [string]$u.smallShaExpected) ('sha=' + $sm.smallSha)",
   "Chk 'small-file-hash' ([string]$sm.sha -eq [string]$u.smallShaExpected) ('sha=' + $sm.sha)"]
];
let c = 0;
for (const [a, b] of reps) { if (s.includes(a)) { s = s.replace(a, b); c += 1; } else { console.log('MISS ' + a.slice(0, 50)); } }
fs.writeFileSync(p, s, 'utf8');
console.log('changed=' + c + '/' + reps.length);
