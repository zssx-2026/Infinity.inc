$ErrorActionPreference='Stop'
$root = Split-Path -Parent $PSScriptRoot
$exe = Join-Path $root 'shell\build\inc_gui-win32-x64\inc_gui.exe'
if (-not (Test-Path $exe)) { throw ('missing ' + $exe) }
$f = Join-Path $PSScriptRoot 'probe-playzone.json'
if (Test-Path $f) { Remove-Item $f -Force }
$flags = @('INFINITY_SHELL_PROBE','INFINITY_SHELL_PROBE_FILE','INFINITY_SHELL_PROBE_PLAYZONE','INFINITY_SHELL_PROBE_UIACTS','INFINITY_SHELL_PROBE_ACTIONS','INFINITY_SHELL_PROBE_SETTINGS','INFINITY_SHELL_PROBE_TOOLBAR','INFINITY_SHELL_PROBE_LIB','INFINITY_SHELL_PROBE_KEYS','INFINITY_SHELL_PROBE_PARTS','INFINITY_SHELL_PROBE_READER')
foreach ($n in $flags) { Remove-Item ('Env:\' + $n) -ErrorAction SilentlyContinue }
$profileDir = Join-Path $PSScriptRoot 'probe-playzone-profile'
if (Test-Path $profileDir) { Remove-Item $profileDir -Recurse -Force }
$env:INFINITY_SHELL_PROBE_PROFILE = $profileDir
$env:INFINITY_SHELL_PROBE='1'; $env:INFINITY_SHELL_PROBE_FILE=$f
$env:INFINITY_SHELL_PROBE_PLAYZONE='1'
$p = Start-Process -FilePath $exe -PassThru -WindowStyle Hidden
if (-not $p.WaitForExit(240000)) { $p.Kill(); throw 'timeout' }
if (-not (Test-Path $f)) { throw 'probe wrote no file' }
$j = [System.IO.File]::ReadAllText($f,[System.Text.Encoding]::UTF8) | ConvertFrom-Json
$u = $j.playzone
$fail = 0
function Chk($n,$ok,$v){ if($ok){Write-Output ('PASS ' + $n + ' ' + $v)}else{Write-Output ('FAIL ' + $n + ' ' + $v); $script:fail++} }
Chk 'no-error' (-not $u.error) ('error=' + $u.error)
$op = $u.steps.open
$nm = $u.steps.name
$pc = $u.steps.primary
$th = $u.steps.theme
$nz = $u.steps.newZone
$cl = $u.steps.closed
Chk 'panel-opened' ($op.open -eq $true -and [string]$op.attr -eq '1' -and $op.saved.open -eq $true) ('open=' + $op.open + ' attr=' + $op.attr + ' savedOpen=' + $op.saved.open)
Chk 'zone-exists' ($op.count -ge 1 -and $op.saved.count -eq $op.count) ('count=' + $op.count + ' savedCount=' + $op.saved.count)
Chk 'select-matches-zones' ($op.options -eq $op.count) ('options=' + $op.options + ' count=' + $op.count)
Chk 'name-saved' ([string]$nm.saved.zone.name -eq 'Probe Zone A') ('saved=' + $nm.saved.zone.name)
Chk 'name-preview-updated' ([string]$nm.previewName -eq 'Probe Zone A') ('preview=' + $nm.previewName)
Chk 'primary-saved' ([string]$pc.saved.zone.primary -eq '#ff8800') ('saved=' + $pc.saved.zone.primary)
Chk 'primary-preview-updated' (([string]$pc.previewBg -match '255, 136, 0') -or ([string]$pc.previewBg -match 'ff8800')) ('bg=' + $pc.previewBg)
Chk 'theme-saved' ([string]$th.themeAttr -eq 'light' -and [string]$th.saved.zone.theme -eq 'light') ('attr=' + $th.themeAttr + ' saved=' + $th.saved.zone.theme)
Chk 'new-zone-added' ($nz.count -eq ($op.count + 1) -and $nz.options -eq $nz.count) ('count=' + $nz.count + ' options=' + $nz.options)
Chk 'new-zone-active' ([string]$nz.activeId -ne [string]$op.activeId -and [string]$nz.activeId -ne '') ('before=' + $op.activeId + ' after=' + $nz.activeId)
Chk 'close-cleared-attr' ($cl.open -eq $false -and [string]$cl.attr -eq '' -and $cl.saved.open -eq $false) ('open=' + $cl.open + ' attr=' + $cl.attr + ' savedOpen=' + $cl.saved.open)
Chk 'close-kept-zones' ($cl.count -eq $nz.count) ('count=' + $cl.count)
if ($fail -eq 0) { Write-Output 'PLAYZONE-PASS'; exit 0 } else { Write-Output ('PLAYZONE-FAIL ' + $fail); exit 1 }
