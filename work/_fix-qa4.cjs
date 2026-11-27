
const fs = require('node:fs');
const p = 'work/qa-viewer-apps.ps1';
let s = fs.readFileSync(p, 'utf8');
const bom = s.charCodeAt(0) === 0xFEFF;
if (bom) s = s.slice(1);
const anchor = "$u = Join-Path $d 'Uninstall.exe'";
if (!s.includes(anchor)) { console.log('NO ANCHOR'); process.exit(1); }
if (s.includes('qa-internal-profile')) { console.log('ALREADY'); process.exit(0); }
s = s.replace(anchor, "# The three internal pages used to be menu entries that only showed a toast.\r\n# This pass proves rows exist, one history row can be dropped alone, a favorite\r\n# survives its toggle, and the profile page writes what was typed.\r\n$outInt = Join-Path $PSScriptRoot 'qa-internal.json'\r\nif (Test-Path -LiteralPath $outInt) { Remove-Item -LiteralPath $outInt -Force }\r\n$intProfile = Join-Path $PSScriptRoot 'qa-internal-profile'\r\nif (Test-Path -LiteralPath $intProfile) { Remove-Item -LiteralPath $intProfile -Recurse -Force }\r\n$env:INFINITY_SHELL_PROBE_PROFILE = $intProfile\r\n$env:INFINITY_SHELL_PROBE_INTERNAL = '1'\r\n$env:INFINITY_SHELL_PROBE_FILE = $outInt\r\n$p12 = Start-Process -FilePath $exe -PassThru -WindowStyle Hidden\r\nif (-not $p12.WaitForExit(300000)) { $p12.Kill(); throw 'internal probe timed out' }\r\n$j12 = [System.IO.File]::ReadAllText($outInt, [System.Text.Encoding]::UTF8) | ConvertFrom-Json\r\n$it = $j12.internal\r\n$iOk = ([string]::IsNullOrEmpty([string]$it.error)) -and (@($it.history).Count -ge 2) -and ($it.historyPage.rows -ge 2) -and ($it.historyDelete.clicked -eq $true) -and ($it.historyDelete.after -eq ($it.historyDelete.before - 1)) -and ($it.historyDelete.rows -eq $it.historyDelete.after) -and ($it.favAfter -eq ($it.favBefore + 1)) -and ($it.favoritesPage.rows -ge 1) -and ($it.collectionsPage.rows -ge 1) -and ([string]$it.profilePage.saved -eq 'Probe User') -and ($it.extensionsPage.rows -ge 6)\r\nWrite-Output ('internal history=' + @($it.history).Count + ' rows=' + $it.historyPage.rows + ' deleted=' + $it.historyDelete.before + '->' + $it.historyDelete.after + ' fav=' + $it.favBefore + '->' + $it.favAfter + ' ext=' + $it.extensionsPage.rows)\r\nif (-not $iOk) { Write-Output 'VIEWER-APPS FAIL (internal)'; exit 1 }\r\nRemove-Item Env:\\INFINITY_SHELL_PROBE_INTERNAL -ErrorAction SilentlyContinue\r\n".replace(/\n/g, '\r\n') + anchor);
fs.writeFileSync(p, '\ufeff' + s, 'utf8');
console.log('inserted');
