[Console]::OutputEncoding=[Text.Encoding]::UTF8
$ErrorActionPreference='Stop'
Set-Location 'D:\dev\DeepSeekHarnessWorkspace\Infinity.inc'
$root = (Get-Location).Path
$dir = Join-Path $root 'shell\build\inc_gui-win32-x64'
$app = Join-Path $dir 'resources\app'
if (-not (Test-Path $dir)) { throw ('no shell dir: ' + $dir) }
# a development probe runs the sources on disk, including the download engine
Copy-Item -Force (Join-Path $root 'shell\main.js') (Join-Path $app 'main.js')
Copy-Item -Force (Join-Path $root 'shell\preload.js') (Join-Path $app 'preload.js')
Copy-Item -Force (Join-Path $root 'shell\downloads.js') (Join-Path $app 'downloads.js')
$json = Join-Path $root 'work\shell-seg-probe.json'
Remove-Item -Force $json -ErrorAction SilentlyContinue
$env:INFINITY_SHELL_PROBE = '1'
$env:INFINITY_SHELL_PROBE_FILE = $json
$env:INFINITY_SHELL_PROBE_DL = '1'
Remove-Item Env:\INFINITY_SHELL_PROBE_PNG -ErrorAction SilentlyContinue
$p = Start-Process -WindowStyle Hidden -FilePath (Join-Path $dir 'inc_gui.exe') -PassThru
$p.WaitForExit(180000) | Out-Null
Remove-Item Env:INFINITY_SHELL_PROBE, Env:INFINITY_SHELL_PROBE_FILE, Env:INFINITY_SHELL_PROBE_DL -ErrorAction SilentlyContinue
$pass = 0; $fail = 0
function Check($name, $cond, $extra) {
  if ($cond) { $script:pass++; Write-Output ('PASS ' + $name + ' :: ' + $extra) }
  else { $script:fail++; Write-Output ('FAIL ' + $name + ' :: ' + $extra) }
}
if (-not (Test-Path $json)) { Write-Output 'no probe file'; exit 1 }
$j = Get-Content $json -Raw -Encoding UTF8 | ConvertFrom-Json
$d = $j.download
if (-not $d) { Write-Output 'no download section'; exit 1 }
Check 'panel-open' ($d.open -eq $true) ('open=' + $d.open)
Check 'item-queued' ($d.items -ge 1) ('items=' + $d.items)
Check 'item-done' ($d.statuses[0] -eq 'done') ('status=' + $d.statuses[0])
# snapshot() reports the chunk count as connections; it survives completion
Check 'segments-split' ($d.connections[0] -ge 2) ('connections=' + $d.connections[0] + ' parts=' + $d.parts[0])
Check 'bytes-received' ($d.received[0] -eq 6291456) ('received=' + $d.received[0])
Check 'file-on-disk' ($d.onDisk -eq 6291456) ('onDisk=' + $d.onDisk)
Check 'bytes-exact' ($d.shaMatches -eq $true) ('sha=' + ([string]$d.sha).Substring(0,12) + ' expected=' + ([string]$d.expected.sha).Substring(0,12))
Write-Output ('SHELL-SEG-PASS ' + $pass + '/' + ($pass + $fail))
if ($fail -gt 0) { exit 1 }
