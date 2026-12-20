$ErrorActionPreference='Stop'
$root = Split-Path -Parent $PSScriptRoot
$exe = Join-Path $root 'shell\build\inc_gui-win32-x64\inc_gui.exe'
if (-not (Test-Path $exe)) { throw ('missing ' + $exe) }
$f = Join-Path $PSScriptRoot 'probe-uiactions.json'
if (Test-Path $f) { Remove-Item $f -Force }
$flags = @('INFINITY_SHELL_PROBE','INFINITY_SHELL_PROBE_FILE','INFINITY_SHELL_PROBE_UIACTS','INFINITY_SHELL_PROBE_ACTIONS','INFINITY_SHELL_PROBE_SETTINGS','INFINITY_SHELL_PROBE_TOOLBAR','INFINITY_SHELL_PROBE_LIB','INFINITY_SHELL_PROBE_KEYS','INFINITY_SHELL_PROBE_PARTS','INFINITY_SHELL_PROBE_READER')
foreach ($n in $flags) { Remove-Item ('Env:\' + $n) -ErrorAction SilentlyContinue }
$profileDir = Join-Path $PSScriptRoot 'probe-uiactions-profile'
if (Test-Path $profileDir) { Remove-Item $profileDir -Recurse -Force }
$env:INFINITY_SHELL_PROBE_PROFILE = $profileDir
$env:INFINITY_SHELL_PROBE='1'; $env:INFINITY_SHELL_PROBE_FILE=$f
$env:INFINITY_SHELL_PROBE_UIACTS='1'
$p = Start-Process -FilePath $exe -PassThru -WindowStyle Hidden
if (-not $p.WaitForExit(240000)) { $p.Kill(); throw 'timeout' }
if (-not (Test-Path $f)) { throw 'probe wrote no file' }
$j = [System.IO.File]::ReadAllText($f,[System.Text.Encoding]::UTF8) | ConvertFrom-Json
$u = $j.uiActions
$fail = 0
function Chk($n,$ok,$v){ if($ok){Write-Output ('PASS ' + $n + ' ' + $v)}else{Write-Output ('FAIL ' + $n + ' ' + $v); $script:fail++} }
Chk 'no-error' (-not $u.error) ('error=' + $u.error)
$d = $u.steps.drag
$da = $u.steps.dragAfter
$dl = $u.steps.dialogOpen
$sv = $u.steps.sessionSave
$cl = $u.steps.sessionClear
$pr = $u.steps.beforeReset
$rs = $u.steps.reset
Chk 'three-tabs-open' (@($d.order0).Count -eq 3) ('rows=' + @($d.order0).Count)
Chk 'drag-live-reorder' ([string]@($d.mid)[0] -eq [string]$d.lastId) ('mid0=' + @($d.mid)[0])
Chk 'drag-moved-state' ([string]@($da.state)[0] -eq [string]$d.lastId) ('state0=' + @($da.state)[0])
Chk 'drag-dom-matches-state' (($da.dom -join ',') -eq ($da.state -join ',')) ('dom=' + ($da.dom -join ',') + ' state=' + ($da.state -join ','))
Chk 'settings-dialog-opened' ($dl.overlay -eq $true -and $dl.dialog -eq $true) ('overlay=' + $dl.overlay + ' dialog=' + $dl.dialog)
Chk 'session-save-wrote-snapshot' ($sv.saved -eq $true) ('saved=' + $sv.saved)
Chk 'session-save-kept-three-tabs' ($sv.tabs -eq 3) ('tabs=' + $sv.tabs)
Chk 'session-save-info-says-three' ([string]$sv.info -match '3') ('info=' + $sv.info)
Chk 'session-clear-removed-key' ($cl.cleared -eq $true) ('cleared=' + $cl.cleared)
Chk 'session-clear-info-changed' ([string]$cl.info -ne [string]$sv.info -and [string]$cl.info -ne '') ('info=' + $cl.info)
Chk 'reset-preview-applied' ([string]$pr.lang -eq 'en-US' -and [string]$pr.theme -eq 'light') ('lang=' + $pr.lang + ' theme=' + $pr.theme)
Chk 'reset-locale-back-to-default' ([string]$rs.locale -eq 'zh-CN' -and [string]$rs.lang -eq 'zh-CN') ('locale=' + $rs.locale + ' lang=' + $rs.lang)
Chk 'reset-theme-back-to-default' ([string]$rs.themeMode -eq 'dark' -and [string]$rs.theme -eq 'dark') ('themeMode=' + $rs.themeMode + ' theme=' + $rs.theme)
Chk 'reset-store-rewritten' ([string]$rs.storeLocale -eq 'zh-CN') ('storeLocale=' + $rs.storeLocale)
Chk 'reset-home-restored' ([string]$rs.home -eq 'about:home' -and [string]$rs.homeInput -eq 'about:home') ('home=' + $rs.home + ' input=' + $rs.homeInput)
if ($fail -eq 0) { Write-Output 'UIACTIONS-PASS'; exit 0 } else { Write-Output ('UIACTIONS-FAIL ' + $fail); exit 1 }
