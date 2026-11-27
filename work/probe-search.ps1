$ErrorActionPreference='Stop'
$root = Split-Path -Parent $PSScriptRoot
$exe = Join-Path $root 'shell\build\inc_gui-win32-x64\inc_gui.exe'
$f = Join-Path $PSScriptRoot 'probe-search.json'
if (Test-Path $f) { Remove-Item $f -Force }
$flags = @('INFINITY_SHELL_PROBE','INFINITY_SHELL_PROBE_FILE','INFINITY_SHELL_PROBE_SEARCH','INFINITY_SHELL_PROBE_SETTINGS','INFINITY_SHELL_PROBE_TOOLBAR','INFINITY_SHELL_PROBE_LIB','INFINITY_SHELL_PROBE_NTP','INFINITY_SHELL_PROBE_KEYS','INFINITY_SHELL_PROBE_HISTORY','INFINITY_SHELL_PROBE_ABOUT','INFINITY_SHELL_PROBE_EXIT','INFINITY_SHELL_PROBE_PAGES','INFINITY_SHELL_PROBE_SESSION_SAVE','INFINITY_SHELL_PROBE_SESSION_READ','INFINITY_SHELL_PROBE_APPS','INFINITY_SHELL_PROBE_QUERY')
foreach ($n in $flags) { Remove-Item ('Env:\' + $n) -ErrorAction SilentlyContinue }
$profileDir = Join-Path $PSScriptRoot 'probe-search-profile'
if (Test-Path $profileDir) { Remove-Item $profileDir -Recurse -Force }
$env:INFINITY_SHELL_PROBE_PROFILE = $profileDir
$env:INFINITY_SHELL_PROBE='1'; $env:INFINITY_SHELL_PROBE_FILE=$f; $env:INFINITY_SHELL_PROBE_SEARCH='1'
$p = Start-Process -FilePath $exe -PassThru -WindowStyle Hidden
if (-not $p.WaitForExit(240000)) { $p.Kill(); throw 'timeout' }
if (-not (Test-Path $f)) { throw 'no probe file' }
$j = [System.IO.File]::ReadAllText($f,[System.Text.Encoding]::UTF8) | ConvertFrom-Json
$sp = $j.searchProbe
$fail = 0
function Chk($n,$ok,$v){ if($ok){Write-Output ('PASS ' + $n + ' ' + $v)}else{Write-Output ('FAIL ' + $n + ' ' + $v); $script:fail++} }
function Step($name){ return ($sp.steps | Where-Object { $_.step -eq $name } | Select-Object -First 1) }
Chk 'probe-no-error' (-not $sp.error) ('error=' + $sp.error)
$all = Step 'all-tabs'
$tm = Step 'title-match'
$um = Step 'url-match'
$miss = Step 'miss'
$cl = Step 'cleared'
Chk 'three-tabs-open' ($all.rows -eq 3) ('rows=' + $all.rows + ' titles=' + ($all.titles -join '|'))
Chk 'tab-titles-real' (($all.titles -join '|') -eq 'Alpha Report|Beta Notes|Third Page') ('titles=' + ($all.titles -join '|'))
Chk 'title-filter-keeps-one' ($tm.rows -eq 1) ('rows=' + $tm.rows + ' titles=' + ($tm.titles -join '|'))
Chk 'title-filter-keeps-right-one' (($tm.titles -join '|') -eq 'Beta Notes') ('titles=' + ($tm.titles -join '|'))
Chk 'url-only-filter-keeps-one' ($um.rows -eq 1) ('rows=' + $um.rows + ' titles=' + ($um.titles -join '|'))
Chk 'url-only-filter-matched-by-url' (($um.titles -join '|') -eq 'Third Page') ('titles=' + ($um.titles -join '|'))
Chk 'miss-shows-nothing' ($miss.rows -eq 0) ('rows=' + $miss.rows)
Chk 'miss-shows-empty-state' ([string]$miss.empty -ne '') ('empty=' + $miss.empty)
Chk 'clearing-restores-all' ($cl.rows -eq 3) ('rows=' + $cl.rows + ' titles=' + ($cl.titles -join '|'))
if ($fail -eq 0) { Write-Output 'SEARCH-PASS'; exit 0 } else { Write-Output ('SEARCH-FAIL ' + $fail); exit 1 }
