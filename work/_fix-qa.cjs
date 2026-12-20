
const fs = require('node:fs');
const p = 'work/qa-viewer-apps.ps1';
let s = fs.readFileSync(p, 'utf8');
if (s.charCodeAt(0) === 0xFEFF) s = s.slice(1);
const oldL = "$uaOk = ([string]::IsNullOrEmpty([string]$ua.error)) -and ([string]@($uaDrag.mid)[0] -eq [string]$uaDrag.lastId)";
const newL = "$uaFirst = @($uaDrag.mid)[0]\r\n$uaOk = ([string]::IsNullOrEmpty([string]$ua.error)) -and ([string]$uaFirst -eq [string]$uaDrag.lastId)";
if (!s.includes(oldL)) { console.log('NO MATCH'); process.exit(1); }
s = s.replace(oldL, newL);
fs.writeFileSync(p, '\ufeff' + s, 'utf8');
console.log('ok');
