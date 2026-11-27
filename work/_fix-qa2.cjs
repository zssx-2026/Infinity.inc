
const fs = require('node:fs');
const p = 'work/qa-viewer-apps.ps1';
let s = fs.readFileSync(p, 'utf8');
const bom = s.charCodeAt(0) === 0xFEFF;
if (bom) s = s.slice(1);
const anchor = "$u = Join-Path $d 'Uninstall.exe'";
if (!s.includes(anchor)) { console.log('NO ANCHOR'); process.exit(1); }
const add = "# The download panel's rows and percentages are painted by the page, so the\r\n# installed build has to prove bytes stop and restart on the real engine.\r\n$outDl = Join-Path $PSScriptRoot 'qa-downloads.json'\r\nif (Test-Path -LiteralPath $outDl) { Remove-Item -LiteralPath $outDl -Force }\r\n$dlProfile = Join-Path $PSScriptRoot 'qa-downloads-profile'\r\nif (Test-Path -LiteralPath $dlProfile) { Remove-Item -LiteralPath $dlProfile -Recurse -Force }\r\n$env:INFINITY_SHELL_PROBE_PROFILE = $dlProfile\r\n$env:INFINITY_SHELL_PROBE_DOWNLOADS = '1'\r\n$env:INFINITY_SHELL_PROBE_FILE = $outDl\r\n$p10 = Start-Process -FilePath $exe -PassThru -WindowStyle Hidden\r\nif (-not $p10.WaitForExit(420000)) { $p10.Kill(); throw 'downloads probe timed out' }\r\n$j10 = [System.IO.File]::ReadAllText($outDl, [System.Text.Encoding]::UTF8) | ConvertFrom-Json\r\n$dl = $j10.downloadsProbe\r\n$dlSt = $dl.steps.started; $dlPa = $dl.steps.paused; $dlFz = $dl.steps.frozen; $dlRs = $dl.steps.resumed; $dlCn = $dl.steps.canceled; $dlSm = $dl.steps.small\r\n$dlOk = ([string]::IsNullOrEmpty([string]$dl.error)) -and ($dl.steps.open.open -eq $true) -and ($dlSt.status -eq 'running') -and ($dlSt.received -gt 0) -and ($dlSt.diskBytes -ge $dlSt.received) -and ($dlPa.status -eq 'paused') -and ($dlFz.received -eq $dlPa.received) -and ($dlRs.received -gt $dlPa.received) -and ($dlCn.status -eq 'canceled') -and ($dlCn.diskExists -eq $false) -and ($dl.steps.removed.count -eq 0) -and ($dlSm.status -eq 'done') -and ($dlSm.diskBytes -eq $dl.smallBytes) -and ([string]$dlSm.sha -eq [string]$dl.smallShaExpected)\r\nWrite-Output ('downloads started=' + $dlSt.received + ' paused=' + $dlPa.received + ' resumed=' + $dlRs.received + ' canceled=' + $dlCn.status + ' small=' + $dlSm.diskBytes)\r\nif (-not $dlOk) { Write-Output 'VIEWER-APPS FAIL (downloads)'; exit 1 }\r\nRemove-Item Env:\\INFINITY_SHELL_PROBE_DOWNLOADS -ErrorAction SilentlyContinue\r\n";
s = s.replace(anchor, add.replace(/\n/g, '\r\n') + anchor);
fs.writeFileSync(p, '\ufeff' + s, 'utf8');
console.log('inserted');
