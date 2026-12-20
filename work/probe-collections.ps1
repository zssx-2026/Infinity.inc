$ErrorActionPreference='Stop'
$root = Split-Path -Parent $PSScriptRoot
$exe = Join-Path $root 'shell\build\inc_gui-win32-x64\inc_gui.exe'
$f = Join-Path $PSScriptRoot 'probe-collections.json'
if (Test-Path $f) { Remove-Item $f -Force }
$flags = @('INFINITY_SHELL_PROBE','INFINITY_SHELL_PROBE_FILE','INFINITY_SHELL_PROBE_COLLECTIONS','INFINITY_SHELL_PROBE_SEARCH','INFINITY_SHELL_PROBE_SETTINGS','INFINITY_SHELL_PROBE_TOOLBAR','INFINITY_SHELL_PROBE_LIB','INFINITY_SHELL_PROBE_NTP','INFINITY_SHELL_PROBE_KEYS','INFINITY_SHELL_PROBE_HISTORY','INFINITY_SHELL_PROBE_ABOUT','INFINITY_SHELL_PROBE_EXIT','INFINITY_SHELL_PROBE_PAGES','INFINITY_SHELL_PROBE_SESSION_SAVE','INFINITY_SHELL_PROBE_SESSION_READ','INFINITY_SHELL_PROBE_APPS','INFINITY_SHELL_PROBE_QUERY','INFINITY_SHELL_PROBE_INTERNAL','INFINITY_SHELL_PROBE_PARTS','INFINITY_SHELL_PROBE_READER','INFINITY_SHELL_PROBE_SHORTCUTS','INFINITY_SHELL_PROBE_UIACTS','INFINITY_SHELL_PROBE_PLAYZONE','INFINITY_SHELL_PROBE_DOWNLOADS')
foreach ($n in $flags) { Remove-Item ('Env:\' + $n) -ErrorAction SilentlyContinue }
$profileDir = Join-Path $PSScriptRoot 'probe-collections-profile'
if (Test-Path $profileDir) { Remove-Item $profileDir -Recurse -Force }
$env:INFINITY_SHELL_PROBE_PROFILE = $profileDir
$env:INFINITY_SHELL_PROBE='1'; $env:INFINITY_SHELL_PROBE_FILE=$f; $env:INFINITY_SHELL_PROBE_COLLECTIONS='1'
$p = Start-Process -FilePath $exe -PassThru -WindowStyle Hidden
if (-not $p.WaitForExit(240000)) { $p.Kill(); throw 'timeout' }
if (-not (Test-Path $f)) { throw 'no probe file' }
$j = [System.IO.File]::ReadAllText($f,[System.Text.Encoding]::UTF8) | ConvertFrom-Json
$cp = $j.collectionsProbe
$fail = 0
function Chk($n,$ok,$v){ if($ok){Write-Output ('PASS ' + $n + ' ' + $v)}else{Write-Output ('FAIL ' + $n + ' ' + $v); $script:fail++} }
function Step($name){ return ($cp.steps | Where-Object { $_.step -eq $name } | Select-Object -First 1) }
Chk 'probe-no-error' (-not $cp.error) ('error=' + $cp.error)
$sv = Step 'saved'
$ed = Step 'editor-open'
$rn = Step 'renamed'
$ag = Step 'api-agrees'
$ar = Step 'after-reload'
$rr = Step 'row-after-reload'
$er = Step 'empty-rejected'
$dl = Step 'deleted'
Chk 'save-created-one' ($sv.count -eq 1) ('count=' + $sv.count + ' names=' + ($sv.names -join '|'))
Chk 'save-captured-two-tabs' (($sv.tabs -join ',') -eq '2') ('tabs=' + ($sv.tabs -join ','))
Chk 'save-painted-a-row' ($sv.rows -eq 1) ('rows=' + $sv.rows + ' titles=' + ($sv.rowTitles -join '|'))
Chk 'rename-button-opens-editor' ($ed.editing -eq $true) ('editing=' + $ed.editing + ' value=' + $ed.value)
Chk 'editor-starts-with-saved-name' ([string]$ed.value -eq [string]$sv.names[0]) ('value=' + $ed.value)
Chk 'rename-wrote-storage' (($rn.names -join '|') -eq 'Probe Collection') ('names=' + ($rn.names -join '|'))
Chk 'rename-repainted-row' (($rn.rowTitles -join '|') -eq 'Probe Collection') ('titles=' + ($rn.rowTitles -join '|'))
Chk 'rename-visible-through-api' ([string]$ag.name -eq 'Probe Collection') ('api=' + $ag.name)
Chk 'rename-survives-reload' (($ar.names -join '|') -eq 'Probe Collection') ('names=' + ($ar.names -join '|'))
Chk 'reload-row-shows-new-name' (($rr.rows -ge 1) -and ([string]$rr.rowTitles[0] -eq 'Probe Collection')) ('rows=' + $rr.rows + ' titles=' + ($rr.rowTitles -join '|'))
Chk 'empty-name-rejected' (($er.names -join '|') -eq 'Probe Collection') ('names=' + ($er.names -join '|'))
Chk 'empty-name-explains-why' ([string]$er.toast -ne '') ('toast=' + $er.toast)
Chk 'delete-empties-storage' ($dl.count -eq 0) ('count=' + $dl.count)
Chk 'delete-removes-row' ($dl.rows -eq 0) ('rows=' + $dl.rows)
if ($fail -eq 0) { Write-Output 'COLLECTIONS-PASS'; exit 0 } else { Write-Output ('COLLECTIONS-FAIL ' + $fail); exit 1 }
