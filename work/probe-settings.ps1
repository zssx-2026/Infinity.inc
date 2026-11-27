$ErrorActionPreference='Stop'
$root = Split-Path -Parent $PSScriptRoot
$exe = Join-Path $root 'shell\build\inc_gui-win32-x64\inc_gui.exe'
if (-not (Test-Path $exe)) { throw ('missing ' + $exe) }
$a = Join-Path $PSScriptRoot 'probe-settings-a.json'
$b = Join-Path $PSScriptRoot 'probe-settings-b.json'
foreach ($f in @($a, $b)) { if (Test-Path $f) { Remove-Item $f -Force } }
$flags = @('INFINITY_SHELL_PROBE','INFINITY_SHELL_PROBE_FILE','INFINITY_SHELL_PROBE_SETTINGS','INFINITY_SHELL_PROBE_TOOLBAR','INFINITY_SHELL_PROBE_LIB','INFINITY_SHELL_PROBE_NTP','INFINITY_SHELL_PROBE_KEYS','INFINITY_SHELL_PROBE_HISTORY','INFINITY_SHELL_PROBE_ABOUT','INFINITY_SHELL_PROBE_EXIT','INFINITY_SHELL_PROBE_PAGES','INFINITY_SHELL_PROBE_SESSION_SAVE','INFINITY_SHELL_PROBE_SESSION_READ','INFINITY_SHELL_PROBE_APPS','INFINITY_SHELL_PROBE_QUERY')
foreach ($n in $flags) { Remove-Item ('Env:\' + $n) -ErrorAction SilentlyContinue }
$profileDir = Join-Path $PSScriptRoot 'probe-settings-profile'
if (Test-Path $profileDir) { Remove-Item $profileDir -Recurse -Force }
$env:INFINITY_SHELL_PROBE_PROFILE = $profileDir
$env:INFINITY_SHELL_PROBE='1'; $env:INFINITY_SHELL_PROBE_FILE=$a
$env:INFINITY_SHELL_PROBE_SETTINGS='save'
$p = Start-Process -FilePath $exe -PassThru -WindowStyle Hidden
if (-not $p.WaitForExit(240000)) { $p.Kill(); throw 'timeout pass A' }
if (-not (Test-Path $a)) { throw 'pass A wrote no probe file' }
$ja = [System.IO.File]::ReadAllText($a,[System.Text.Encoding]::UTF8) | ConvertFrom-Json
$env:INFINITY_SHELL_PROBE_SETTINGS='read'; $env:INFINITY_SHELL_PROBE_FILE=$b
$p2 = Start-Process -FilePath $exe -PassThru -WindowStyle Hidden
if (-not $p2.WaitForExit(240000)) { $p2.Kill(); throw 'timeout pass B' }
if (-not (Test-Path $b)) { throw 'pass B wrote no probe file' }
$jb = [System.IO.File]::ReadAllText($b,[System.Text.Encoding]::UTF8) | ConvertFrom-Json
$fail = 0
function Chk($n,$ok,$v){ if($ok){Write-Output ('PASS ' + $n + ' ' + $v)}else{Write-Output ('FAIL ' + $n + ' ' + $v); $script:fail++} }
$sa = $ja.settingsProbe
$sb = $jb.settingsProbe
Chk 'save-no-error' (-not $sa.error) ('error=' + $sa.error)
Chk 'save-wrote-locale' ([string]$sa.settings.locale -eq 'en-US') ('locale=' + $sa.settings.locale)
Chk 'save-store-has-locale' ($sa.storeHasLocale -eq $true) ('storeBytes=' + $sa.storeBytes)
Chk 'save-store-has-home' ($sa.storeHasHome -eq $true) ('storeBytes=' + $sa.storeBytes)
Chk 'save-profile-is-ours' ([string]$sa.profile -eq $profileDir) ('profile=' + $sa.profile)
Chk 'read-no-error' (-not $sb.error) ('error=' + $sb.error)
Chk 'read-locale-survived' ([string]$sb.locale -eq 'en-US') ('locale=' + $sb.locale)
Chk 'read-locale-applied' ([string]$sb.lang -eq 'en-US') ('lang=' + $sb.lang)
Chk 'read-theme-survived' ([string]$sb.theme -eq 'dark') ('theme=' + $sb.theme)
Chk 'read-theme-applied' ([string]$sb.themeApplied -eq 'dark') ('applied=' + $sb.themeApplied)
Chk 'read-sidebar-survived' ($sb.sidebar -eq $false) ('sidebar=' + $sb.sidebar)
Chk 'read-sidebar-applied' ($sb.collapsed -eq $true) ('collapsed=' + $sb.collapsed)
Chk 'read-home-survived' ([string]$sb.home -eq 'about:history') ('home=' + $sb.home)
Chk 'read-exit-ask-survived' ($sb.exitAsk -eq $false) ('exitAsk=' + $sb.exitAsk)
Chk 'read-menu-is-english' ([string]$sb.aboutLabel -eq 'About') ('aboutLabel=' + $sb.aboutLabel)
if ($fail -eq 0) { Write-Output 'SETTINGS-PASS'; exit 0 } else { Write-Output ('SETTINGS-FAIL ' + $fail); exit 1 }
