$ErrorActionPreference='Stop'
$root = Split-Path -Parent $PSScriptRoot
$exe = Join-Path $root 'shell\build\inc_gui-win32-x64\inc_gui.exe'
if (-not (Test-Path $exe)) { throw ('missing ' + $exe) }
$a = Join-Path $PSScriptRoot 'probe-lib-a.json'
$b = Join-Path $PSScriptRoot 'probe-lib-b.json'
foreach ($f in @($a, $b)) { if (Test-Path $f) { Remove-Item $f -Force } }
$flags = @('INFINITY_SHELL_PROBE','INFINITY_SHELL_PROBE_FILE','INFINITY_SHELL_PROBE_LIB','INFINITY_SHELL_PROBE_NTP','INFINITY_SHELL_PROBE_KEYS','INFINITY_SHELL_PROBE_HISTORY','INFINITY_SHELL_PROBE_ABOUT','INFINITY_SHELL_PROBE_EXIT','INFINITY_SHELL_PROBE_PAGES','INFINITY_SHELL_PROBE_SESSION_SAVE','INFINITY_SHELL_PROBE_SESSION_READ','INFINITY_SHELL_PROBE_APPS','INFINITY_SHELL_PROBE_QUERY')
foreach ($n in $flags) { Remove-Item ('Env:\' + $n) -ErrorAction SilentlyContinue }

# Pass A writes a favorite and a collection into a clean profile.
$profileDir = Join-Path $PSScriptRoot 'probe-lib-profile'
if (Test-Path $profileDir) { Remove-Item $profileDir -Recurse -Force }
$env:INFINITY_SHELL_PROBE_PROFILE = $profileDir
$env:INFINITY_SHELL_PROBE='1'; $env:INFINITY_SHELL_PROBE_FILE=$a
$env:INFINITY_SHELL_PROBE_LIB='save'
$p = Start-Process -FilePath $exe -PassThru -WindowStyle Hidden
if (-not $p.WaitForExit(240000)) { $p.Kill(); throw 'timeout pass A' }
if (-not (Test-Path $a)) { throw 'pass A wrote no probe file' }
$ja = [System.IO.File]::ReadAllText($a,[System.Text.Encoding]::UTF8) | ConvertFrom-Json

# Pass B is an ordinary launch on the same profile: the star and the collection
# must come back from disk, not from the previous process's memory.
$env:INFINITY_SHELL_PROBE_LIB='read'; $env:INFINITY_SHELL_PROBE_FILE=$b
$p2 = Start-Process -FilePath $exe -PassThru -WindowStyle Hidden
if (-not $p2.WaitForExit(240000)) { $p2.Kill(); throw 'timeout pass B' }
if (-not (Test-Path $b)) { throw 'pass B wrote no probe file' }
$jb = [System.IO.File]::ReadAllText($b,[System.Text.Encoding]::UTF8) | ConvertFrom-Json

$fail = 0
function Chk($n,$ok,$v){ if($ok){Write-Output ('PASS ' + $n + ' ' + $v)}else{Write-Output ('FAIL ' + $n + ' ' + $v); $script:fail++} }
$la = $ja.library
$lb = $jb.library
Chk 'save-no-error' (-not $la.error) ('error=' + $la.error)
Chk 'save-mode' ([string]$la.mode -eq 'save') ('mode=' + $la.mode)
Chk 'save-star-set' ($la.hasTarget -eq $true) ('hasTarget=' + $la.hasTarget)
Chk 'save-star-count-grew' ([int]$la.after.favs -eq ([int]$la.before.favs + 1)) ('before=' + $la.before.favs + ' after=' + $la.after.favs)
Chk 'save-collection-created' ($la.savedCol -eq $true -and [string]$la.colName -eq 'probe-collection') ('savedCol=' + $la.savedCol + ' name=' + $la.colName)
Chk 'save-collection-holds-tabs' ([int]$la.colTabs -ge 1) ('colTabs=' + $la.colTabs)
Chk 'save-wrote-settings-store' ($la.raw.settings -eq $true) ('raw=' + ($la.raw | ConvertTo-Json -Compress))
Chk 'save-wrote-collections-store' ($la.raw.collections -eq $true) ('raw=' + ($la.raw | ConvertTo-Json -Compress))
Chk 'save-profile-is-ours' ([string]$la.profile -eq $profileDir) ('profile=' + $la.profile)
Chk 'read-no-error' (-not $lb.error) ('error=' + $lb.error)
Chk 'read-star-survived' ($lb.hasTarget -eq $true) ('hasTarget=' + $lb.hasTarget)
Chk 'read-star-count-same' ([int]$lb.favs -eq [int]$la.after.favs) ('launch1=' + $la.after.favs + ' launch2=' + $lb.favs)
Chk 'read-collection-survived' ([int]$lb.cols -eq [int]$la.after.cols -and [int]$lb.cols -ge 1) ('launch1=' + $la.after.cols + ' launch2=' + $lb.cols)
Chk 'read-collection-named' (([string]($lb.colNames -join '|')) -match 'probe-collection') ('names=' + ($lb.colNames -join '|'))
Chk 'read-collection-still-has-tabs' ([int]$lb.colTabs -ge 1) ('colTabs=' + $lb.colTabs)
if ($fail -eq 0) { Write-Output 'LIBRARY-PASS'; exit 0 } else { Write-Output ('LIBRARY-FAIL ' + $fail); exit 1 }
