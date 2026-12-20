$ErrorActionPreference='Stop'
$root = Split-Path -Parent $PSScriptRoot
$exe = Join-Path $root 'shell\build\inc_gui-win32-x64\inc_gui.exe'
$f = Join-Path $PSScriptRoot 'probe-shortcuts.json'
if (Test-Path $f) { Remove-Item $f -Force }
$flags = @('INFINITY_SHELL_PROBE','INFINITY_SHELL_PROBE_FILE','INFINITY_SHELL_PROBE_SHORTCUTS','INFINITY_SHELL_PROBE_SEARCH','INFINITY_SHELL_PROBE_SETTINGS','INFINITY_SHELL_PROBE_TOOLBAR','INFINITY_SHELL_PROBE_LIB','INFINITY_SHELL_PROBE_NTP','INFINITY_SHELL_PROBE_HISTORY','INFINITY_SHELL_PROBE_ABOUT','INFINITY_SHELL_PROBE_EXIT','INFINITY_SHELL_PROBE_PAGES','INFINITY_SHELL_PROBE_SESSION_SAVE','INFINITY_SHELL_PROBE_SESSION_READ','INFINITY_SHELL_PROBE_APPS','INFINITY_SHELL_PROBE_QUERY')
foreach ($n in $flags) { Remove-Item ('Env:\' + $n) -ErrorAction SilentlyContinue }
$profileDir = Join-Path $PSScriptRoot 'probe-shortcuts-profile'
if (Test-Path $profileDir) { Remove-Item $profileDir -Recurse -Force }
$env:INFINITY_SHELL_PROBE_PROFILE = $profileDir
$env:INFINITY_SHELL_PROBE='1'; $env:INFINITY_SHELL_PROBE_FILE=$f; $env:INFINITY_SHELL_PROBE_SHORTCUTS='1'
$p = Start-Process -FilePath $exe -PassThru -WindowStyle Hidden
if (-not $p.WaitForExit(300000)) { $p.Kill(); throw 'timeout' }
if (-not (Test-Path $f)) { throw 'no probe file' }
$j = [System.IO.File]::ReadAllText($f,[System.Text.Encoding]::UTF8) | ConvertFrom-Json
$kp = $j.shortcutsProbe
$fail = 0
function Chk($n,$ok,$v){ if($ok){Write-Output ('PASS ' + $n + ' ' + $v)}else{Write-Output ('FAIL ' + $n + ' ' + $v); $script:fail++} }
function Step($name){ return ($kp.steps | Where-Object { $_.step -eq $name } | Select-Object -First 1) }
Chk 'probe-no-error' (-not $kp.error) ('error=' + $kp.error)
$ct = Step 'ctrl-t'; $cw = Step 'ctrl-w'; $cl = Step 'ctrl-l'
$cd1 = Step 'ctrl-d-on'; $cd2 = Step 'ctrl-d-off'
$al = Step 'alt-left'; $ar = Step 'alt-right'
$ctab = Step 'ctrl-tab'; $c1 = Step 'ctrl-1'; $ch = Step 'ctrl-h'
$cj1 = Step 'ctrl-j-open'; $cj2 = Step 'ctrl-j-close'
$cse = Step 'ctrl-shift-e'; $csg = Step 'ctrl-shift-g'
$cso = Step 'ctrl-shift-o'; $csy = Step 'ctrl-shift-y'; $csp = Step 'ctrl-shift-p'
$f6 = Step 'f6'; $esc = Step 'escape'
Chk 'ctrl-t-opens-tab' ($ct.tabs -eq 2 -and $ct.prevented -eq $true) ('tabs=' + $ct.tabs + ' prevented=' + $ct.prevented)
Chk 'ctrl-t-opens-home' ([string]$ct.url -eq 'about:home') ('url=' + $ct.url)
Chk 'ctrl-w-closes-tab' ($cw.tabs -eq 1 -and $cw.prevented -eq $true) ('tabs=' + $cw.tabs + ' prevented=' + $cw.prevented)
Chk 'ctrl-l-focuses-address' ([string]$cl.value -eq 'address' -and $cl.prevented -eq $true) ('active=' + $cl.value)
Chk 'ctrl-d-adds-favorite' ($cd1.fav -eq $true -and $cd1.prevented -eq $true) ('fav=' + $cd1.fav)
Chk 'ctrl-d-removes-favorite' ($cd2.fav -eq $false) ('fav=' + $cd2.fav + ' url=' + $cd2.url)
Chk 'alt-left-goes-back' ([string]$al.url -match 'alpha\.html$') ('url=' + $al.url + ' prevented=' + $al.prevented)
Chk 'alt-right-goes-forward' ([string]$ar.url -match 'beta\.html$') ('url=' + $ar.url + ' prevented=' + $ar.prevented)
Chk 'ctrl-tab-switches' ($ctab.activeId -ne $ctab.prevId -and $ctab.prevented -eq $true) ('prev=' + $ctab.prevId + ' active=' + $ctab.activeId)
Chk 'ctrl-1-first-tab' ($c1.activeId -eq $c1.firstId -and $c1.prevented -eq $true) ('active=' + $c1.activeId + ' first=' + $c1.firstId)
Chk 'ctrl-h-opens-history' ([string]$ch.url -eq 'about:history' -and $ch.prevented -eq $true) ('url=' + $ch.url)
Chk 'ctrl-j-opens-downloads' ($cj1.value -eq $true) ('visible=' + $cj1.value)
Chk 'ctrl-j-closes-downloads' ($cj2.value -eq $false) ('visible=' + $cj2.value)
Chk 'ctrl-shift-e-collapses-sidebar' ($cse.value -eq $true) ('collapsed=' + $cse.value)
Chk 'ctrl-shift-g-opens-playzone' ($csg.value -eq $true) ('open=' + $csg.value)
Chk 'ctrl-shift-o-favorites' ([string]$cso.url -eq 'about:favorites') ('url=' + $cso.url)
Chk 'ctrl-shift-y-collections' ([string]$csy.url -eq 'about:collections') ('url=' + $csy.url)
Chk 'ctrl-shift-p-protocol-panel' ($csp.value -eq $true) ('open=' + $csp.value)
Chk 'f6-focuses-address' ([string]$f6.value -eq 'address') ('active=' + $f6.value)
Chk 'escape-closes-devtools' ($esc.value -eq $false) ('open=' + $esc.value)
Write-Output ('steps=' + $kp.steps.Count)
if ($fail -eq 0) { Write-Output 'SHORTCUTS-PASS'; exit 0 } else { Write-Output ('SHORTCUTS-FAIL ' + $fail); exit 1 }
