$ErrorActionPreference='Stop'
$root = Split-Path -Parent $PSScriptRoot
$exe = Join-Path $root 'shell\build\inc_gui-win32-x64\inc_gui.exe'
if (-not (Test-Path $exe)) { throw ('missing ' + $exe) }
$out = Join-Path $PSScriptRoot 'probe-toolbar.json'
if (Test-Path $out) { Remove-Item $out -Force }
$flags = @('INFINITY_SHELL_PROBE','INFINITY_SHELL_PROBE_FILE','INFINITY_SHELL_PROBE_TOOLBAR','INFINITY_SHELL_PROBE_LIB','INFINITY_SHELL_PROBE_NTP','INFINITY_SHELL_PROBE_KEYS','INFINITY_SHELL_PROBE_HISTORY','INFINITY_SHELL_PROBE_ABOUT','INFINITY_SHELL_PROBE_EXIT','INFINITY_SHELL_PROBE_PAGES','INFINITY_SHELL_PROBE_SESSION_SAVE','INFINITY_SHELL_PROBE_SESSION_READ','INFINITY_SHELL_PROBE_APPS','INFINITY_SHELL_PROBE_QUERY')
foreach ($n in $flags) { Remove-Item ('Env:\' + $n) -ErrorAction SilentlyContinue }
$profileDir = Join-Path $PSScriptRoot 'probe-toolbar-profile'
if (Test-Path $profileDir) { Remove-Item $profileDir -Recurse -Force }
$env:INFINITY_SHELL_PROBE_PROFILE = $profileDir
$env:INFINITY_SHELL_PROBE='1'; $env:INFINITY_SHELL_PROBE_FILE=$out
$env:INFINITY_SHELL_PROBE_TOOLBAR='1'
$p = Start-Process -FilePath $exe -PassThru -WindowStyle Hidden
if (-not $p.WaitForExit(240000)) { $p.Kill(); throw 'timeout' }
if (-not (Test-Path $out)) { throw 'probe wrote no file' }
$j = [System.IO.File]::ReadAllText($out,[System.Text.Encoding]::UTF8) | ConvertFrom-Json
$t = $j.toolbar
$fail = 0
function Chk($n,$ok,$v){ if($ok){Write-Output ('PASS ' + $n + ' ' + $v)}else{Write-Output ('FAIL ' + $n + ' ' + $v); $script:fail++} }
$step = @{}
foreach ($s in $t.steps) { $step[[string]$s.step] = $s }
Chk 'no-error' (-not $t.error) ('error=' + $t.error)
Chk 'opened-second-page' ([string]$step['opened'].url -eq [string]$t.b) ('opened=' + $step['opened'].url + ' want=' + $t.b)
Chk 'back-moved-to-first' ([string]$step['back'].url -eq [string]$t.a) ('back=' + $step['back'].url + ' want=' + $t.a)
Chk 'forward-moved-to-second' ([string]$step['forward'].url -eq [string]$t.b) ('forward=' + $step['forward'].url + ' want=' + $t.b)
Chk 'reload-reloaded-guest' ([int]$step['reload'].loads -ge 1) ('loads=' + $step['reload'].loads)
Chk 'star-was-off' ($step['favorite'].fav.before -eq $false) ('before=' + $step['favorite'].fav.before)
Chk 'star-turned-on' ($step['favorite'].fav.after -eq $true) ('after=' + $step['favorite'].fav.after)
Chk 'star-turned-off-again' ($step['unfavorite'].fav.after -eq $false) ('after=' + $step['unfavorite'].fav.after)
Chk 'playzone-was-closed' ($step['playzone'].pz.before -eq $false) ('before=' + $step['playzone'].pz.before)
Chk 'playzone-opened' ($step['playzone'].pz.after -eq $true) ('after=' + $step['playzone'].pz.after)
Chk 'playzone-closed-again' ($step['playzone-closed'].open -eq $false) ('open=' + $step['playzone-closed'].open)
Chk 'home-went-to-setting' ([string]$step['home'].url -eq [string]$t.homeSetting -or [string]$step['home'].url -eq 'about:home') ('url=' + $step['home'].url + ' setting=' + $t.homeSetting)
Chk 'sidebar-collapsed-by-default' ($step['sidebar'].sidebar.collapsed0 -eq $false) ('collapsed0=' + $step['sidebar'].sidebar.collapsed0)
Chk 'sidebar-toggle-collapses' ($step['sidebar'].sidebar.collapsed1 -eq $true) ('collapsed1=' + $step['sidebar'].sidebar.collapsed1)
Chk 'sidebar-toggle-restores' ($step['sidebar'].sidebar.collapsed2 -eq $false) ('collapsed2=' + $step['sidebar'].sidebar.collapsed2)
Chk 'tab-list-opens-sidebar' ($step['tab-list'].tabList.collapsed -eq $false) ('collapsed=' + $step['tab-list'].tabList.collapsed)
Chk 'tab-list-focuses-search' ([string]$step['tab-list'].tabList.focus -eq 'sbSearch') ('focus=' + $step['tab-list'].tabList.focus)
Chk 'menu-opens' ($step['menu'].menu.open1 -eq $true) ('open1=' + $step['menu'].menu.open1)
Chk 'menu-closes' ($step['menu'].menu.open2 -eq $false) ('open2=' + $step['menu'].menu.open2)
Chk 'menu-protocol-opens-panel' ($step['protocol-panel'].devtools.panelOpen -eq $true -and $step['protocol-panel'].devtools.menuHidden -eq $true) ('panel=' + $step['protocol-panel'].devtools.panelOpen + ' menuHidden=' + $step['protocol-panel'].devtools.menuHidden)
Chk 'panel-on-protocol-tab' ([string]$step['protocol-panel'].devtools.tab -eq 'protocol') ('tab=' + $step['protocol-panel'].devtools.tab)
Chk 'simulate-writes-log' ([int]$step['protocol-simulate'].log.after -gt [int]$step['protocol-simulate'].log.before) ('before=' + $step['protocol-simulate'].log.before + ' after=' + $step['protocol-simulate'].log.after)
Chk 'clear-empties-log' ([int]$step['protocol-simulate'].log.cleared -lt [int]$step['protocol-simulate'].log.after) ('cleared=' + $step['protocol-simulate'].log.cleared)
if ($fail -eq 0) { Write-Output 'TOOLBAR-PASS'; exit 0 } else { Write-Output ('TOOLBAR-FAIL ' + $fail); exit 1 }
