$ErrorActionPreference='Stop'
$root = Split-Path -Parent $PSScriptRoot
$exe = Join-Path $root 'shell\build\inc_gui-win32-x64\inc_gui.exe'
if (-not (Test-Path $exe)) { throw ('missing ' + $exe) }
$a = Join-Path $PSScriptRoot 'shell-session-a.json'
$b = Join-Path $PSScriptRoot 'shell-session-b.json'
foreach ($f in @($a, $b)) { if (Test-Path $f) { Remove-Item $f -Force } }
$flags = @('INFINITY_SHELL_PROBE','INFINITY_SHELL_PROBE_FILE','INFINITY_SHELL_PROBE_NTP','INFINITY_SHELL_PROBE_KEYS','INFINITY_SHELL_PROBE_HISTORY','INFINITY_SHELL_PROBE_ABOUT','INFINITY_SHELL_PROBE_EXIT','INFINITY_SHELL_PROBE_PAGES','INFINITY_SHELL_PROBE_SESSION_SAVE','INFINITY_SHELL_PROBE_SESSION_READ','INFINITY_SHELL_PROBE_QUERY')
foreach ($n in $flags) { Remove-Item ('Env:\' + $n) -ErrorAction SilentlyContinue }

# Pass A: an explicit url= disables restore, so this launch starts clean with a
# tab on a port that will never be listening (19999), then saves that session.
$profileDir = Join-Path $PSScriptRoot 'probe-session-profile'
if (Test-Path $profileDir) { Remove-Item $profileDir -Recurse -Force }
$env:INFINITY_SHELL_PROBE_PROFILE = $profileDir
$env:INFINITY_SHELL_PROBE='1'; $env:INFINITY_SHELL_PROBE_FILE=$a
$env:INFINITY_SHELL_PROBE_QUERY='url=http://127.0.0.1:19999/'
$env:INFINITY_SHELL_PROBE_SESSION_SAVE='1'
$p = Start-Process -FilePath $exe -PassThru -WindowStyle Hidden
if (-not $p.WaitForExit(180000)) { $p.Kill(); throw 'timeout pass A' }
$ja = [System.IO.File]::ReadAllText($a,[System.Text.Encoding]::UTF8) | ConvertFrom-Json

# Pass B: ordinary launch (no url=), so the saved session must come back, and
# the dead 19999 tab must be re-pointed at this launch's server.
Remove-Item Env:\INFINITY_SHELL_PROBE_QUERY
Remove-Item Env:\INFINITY_SHELL_PROBE_SESSION_SAVE
$env:INFINITY_SHELL_PROBE_SESSION_READ='1'; $env:INFINITY_SHELL_PROBE_FILE=$b
$p2 = Start-Process -FilePath $exe -PassThru -WindowStyle Hidden
if (-not $p2.WaitForExit(180000)) { $p2.Kill(); throw 'timeout pass B' }
$jb = [System.IO.File]::ReadAllText($b,[System.Text.Encoding]::UTF8) | ConvertFrom-Json

$fail = 0
function Chk($n,$ok,$v){ if($ok){Write-Output ('PASS ' + $n + ' ' + $v)}else{Write-Output ('FAIL ' + $n + ' ' + $v); $script:fail++} }
$tabsA = [string]($ja.sessionProbe.tabs -join '|')
$tabsB = [string]($jb.sessionProbe.tabs -join '|')
$homeB = [string]$jb.sessionProbe.home
Chk 'save-reports-ok' ($ja.sessionProbe.saved -eq $true -and -not $ja.sessionProbe.error) ('saved=' + $ja.sessionProbe.saved + ' error=' + $ja.sessionProbe.error)
Chk 'save-had-dead-port-tab' ($tabsA -match '127\.0\.0\.1:19999') ('tabs=' + $tabsA)
Chk 'save-had-history-tab' ($tabsA -match 'history about:history') ('tabs=' + $tabsA)
Chk 'session-file-exists' (Test-Path ([string]$ja.sessionFile)) ([string]$ja.sessionFile)
Chk 'session-file-nonempty' ((Test-Path ([string]$ja.sessionFile)) -and ((Get-Item ([string]$ja.sessionFile)).Length -gt 40)) ('bytes=' + (Get-Item ([string]$ja.sessionFile)).Length)
Chk 'second-launch-restored' ([int]$jb.sessionProbe.restored -ge 2) ('tabs=' + $tabsB)
Chk 'restored-history-tab' ($tabsB -match 'history about:history') ('tabs=' + $tabsB)
Chk 'restored-setting-on' ($jb.sessionProbe.restoreSetting -eq $true) ('restoreSetting=' + $jb.sessionProbe.restoreSetting)
Chk 'restored-web-tab-on-current-port' ($tabsB -match ('web ' + [regex]::Escape($homeB))) ('want=' + $homeB + ' got=' + $tabsB)
Chk 'no-dead-port-left' (-not ($tabsB -match '19999')) ('tabs=' + $tabsB)
if (Test-Path ([string]$ja.sessionFile)) { Remove-Item ([string]$ja.sessionFile) -Force }
if ($fail -eq 0) { Write-Output 'SESSION-RESTORE PASS' ; exit 0 } else { Write-Output ('SESSION-RESTORE FAIL ' + $fail); exit 1 }
