
const fs = require('node:fs');
const p = 'work/probe-internal.ps1';
let s = fs.readFileSync(p, 'utf8');
const bom = s.charCodeAt(0) === 0xFEFF;
if (bom) s = s.slice(1);
s = s.replace("Write-Output ('extensions_page rows=' + $i.extensionsPage.rows + ' title=' + $i.extensionsPage.title)",
  "Write-Output ('extensions_page rows=' + $i.extensionsPage.rows + ' title=' + $i.extensionsPage.title)\r\nWrite-Output ('history_delete clicked=' + $i.historyDelete.clicked + ' before=' + $i.historyDelete.before + ' after=' + $i.historyDelete.after + ' rows=' + $i.historyDelete.rows)");
s = s.replace("-and ($i.extensionsPage.rows -ge 6)",
  "-and ($i.extensionsPage.rows -ge 6) -and ($i.historyDelete.clicked -eq $true) -and ($i.historyDelete.after -eq ($i.historyDelete.before - 1)) -and ($i.historyDelete.rows -eq $i.historyDelete.after)");
fs.writeFileSync(p, '\ufeff' + s, 'utf8');
console.log('patched');
