$ErrorActionPreference='Stop'
$root = Split-Path -Parent $PSScriptRoot
$exe = Join-Path $root 'shell\build\inc_gui-win32-x64\inc_gui.exe'
if (-not (Test-Path $exe)) { throw ('missing ' + $exe) }
$f = Join-Path $PSScriptRoot 'probe-downloads.json'
if (Test-Path $f) { Remove-Item $f -Force }
$flags = @('INFINITY_SHELL_PROBE','INFINITY_SHELL_PROBE_FILE','INFINITY_SHELL_PROBE_DOWNLOADS','INFINITY_SHELL_PROBE_PLAYZONE','INFINITY_SHELL_PROBE_UIACTS','INFINITY_SHELL_PROBE_ACTIONS','INFINITY_SHELL_PROBE_SETTINGS','INFINITY_SHELL_PROBE_TOOLBAR','INFINITY_SHELL_PROBE_LIB','INFINITY_SHELL_PROBE_KEYS','INFINITY_SHELL_PROBE_PARTS','INFINITY_SHELL_PROBE_READER')
foreach ($n in $flags) { Remove-Item ('Env:\' + $n) -ErrorAction SilentlyContinue }
$profileDir = Join-Path $PSScriptRoot 'probe-downloads-profile'
if (Test-Path $profileDir) { Remove-Item $profileDir -Recurse -Force }
$env:INFINITY_SHELL_PROBE_PROFILE = $profileDir
$env:INFINITY_SHELL_PROBE='1'; $env:INFINITY_SHELL_PROBE_FILE=$f
$env:INFINITY_SHELL_PROBE_DOWNLOADS='1'
$p = Start-Process -FilePath $exe -PassThru -WindowStyle Hidden
if (-not $p.WaitForExit(300000)) { $p.Kill(); throw 'timeout' }
if (-not (Test-Path $f)) { throw 'probe wrote no file' }
$j = [System.IO.File]::ReadAllText($f,[System.Text.Encoding]::UTF8) | ConvertFrom-Json
$u = $j.downloadsProbe
$fail = 0
function Chk($n,$ok,$v){ if($ok){Write-Output ('PASS ' + $n + ' ' + $v)}else{Write-Output ('FAIL ' + $n + ' ' + $v); $script:fail++} }
Chk 'no-error' (-not $u.error) ('error=' + $u.error)
$op = $u.steps.open
$st = $u.steps.started
$pa = $u.steps.paused
$fz = $u.steps.frozen
$rs = $u.steps.resumed
$cn = $u.steps.canceled
$rm = $u.steps.removed
$sm = $u.steps.small
Chk 'panel-opened' ($op.open -eq $true) ('open=' + $op.open + ' rows=' + $op.rows)
Chk 'download-started' ($st.status -eq 'running' -and $st.received -gt 0 -and $st.total -eq $u.bigBytes) ('status=' + $st.status + ' received=' + $st.received + ' total=' + $st.total)
Chk 'bytes-on-disk' ($st.diskBytes -ge $st.received -and $st.diskBytes -gt 0) ('disk=' + $st.diskBytes + ' received=' + $st.received + ' preallocated=' + ($st.diskBytes -eq $st.total))
Chk 'pause-button-offered' ([string]$st.btns -match 'pause') ('btns=' + $st.btns)
Chk 'pause-reached-engine' ($pa.status -eq 'paused') ('status=' + $pa.status)
Chk 'pause-stops-bytes' ($fz.received -eq $pa.received -and $fz.diskBytes -eq $pa.diskBytes) ('paused=' + $pa.received + '/' + $pa.diskBytes + ' later=' + $fz.received + '/' + $fz.diskBytes)
Chk 'resume-button-offered' ([string]$pa.btns -match 'resume') ('btns=' + $pa.btns)
Chk 'resume-grows-bytes' ($rs.received -gt $pa.received) ('before=' + $pa.received + ' after=' + $rs.received)
Chk 'cancel-reached-engine' ($cn.status -eq 'canceled') ('status=' + $cn.status)
Chk 'cancel-removes-partial' ($cn.diskExists -eq $false) ('exists=' + $cn.diskExists + ' file=' + $cn.file)
Chk 'remove-drops-row' ($rm.count -eq 0 -and $rm.rows -eq 0) ('count=' + $rm.count + ' rows=' + $rm.rows)
Chk 'small-file-done' ($sm.status -eq 'done' -and $sm.diskBytes -eq $u.smallBytes) ('status=' + $sm.status + ' disk=' + $sm.diskBytes + ' expected=' + $u.smallBytes)
Chk 'small-file-hash' ([string]$sm.sha -eq [string]$u.smallShaExpected) ('sha=' + $sm.sha)
if ($fail -eq 0) { Write-Output 'DOWNLOADS-PASS'; exit 0 } else { Write-Output ('DOWNLOADS-FAIL ' + $fail); exit 1 }
