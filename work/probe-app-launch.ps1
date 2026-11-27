$ErrorActionPreference='Stop'
$root = Split-Path -Parent $PSScriptRoot
$exe = Join-Path $root 'shell\build\inc_gui-win32-x64\inc_gui.exe'
if (-not (Test-Path $exe)) { Write-Output ('APP-LAUNCH FAIL missing ' + $exe); exit 1 }
$out = Join-Path $PSScriptRoot 'shell-app-launch.json'
if (Test-Path $out) { Remove-Item $out -Force }
$before = @(Get-Process -Name 'int_cli' -ErrorAction SilentlyContinue).Count
# A card click starts a real product process, so this needs a profile of its own
# and must not share the session or history stores of the other probes.
$profileDir = Join-Path $PSScriptRoot 'probe-profile-app'
if (Test-Path $profileDir) { Remove-Item $profileDir -Recurse -Force }
$env:INFINITY_SHELL_PROBE='1'
$env:INFINITY_SHELL_PROBE_FILE=$out
$env:INFINITY_SHELL_PROBE_APPS='1'
$env:INFINITY_SHELL_PROBE_PROFILE=$profileDir
foreach ($n in 'NTP','KEYS','HISTORY','ABOUT','EXIT','PAGES','SESSION_SAVE','SESSION_READ','QUERY','APP') { Remove-Item ('Env:\INFINITY_SHELL_PROBE_' + $n) -ErrorAction SilentlyContinue }
$p = Start-Process -FilePath $exe -PassThru -WindowStyle Hidden
if (-not $p.WaitForExit(180000)) { $p.Kill(); Write-Output 'APP-LAUNCH FAIL timeout'; exit 1 }
if (-not (Test-Path $out)) { Write-Output 'APP-LAUNCH FAIL no-probe-file'; exit 1 }
$j = [System.IO.File]::ReadAllText($out,[System.Text.Encoding]::UTF8) | ConvertFrom-Json
$a = $j.apps
$fail = 0
function Chk($n,$ok,$v){ if($ok){Write-Output ('PASS ' + $n + ' ' + $v)}else{Write-Output ('FAIL ' + $n + ' ' + $v); $script:fail++} }
Chk 'product-url-loopback' (([string]$a.url) -match '^http://127\.0\.0\.1:\d+/$') ('url=' + $a.url)
Chk 'no-launch-error' ([string]::IsNullOrEmpty([string]$a.error)) ('error=' + $a.error)
Chk 'not-still-pending' ($a.pending -eq $false) ('pending=' + $a.pending)
Chk 'process-alive' ($a.procAlive -eq $true) ('procAlive=' + $a.procAlive)
Chk 'tab-followed-product' ([string]$a.tabUrl -eq [string]$a.url) ('tabUrl=' + $a.tabUrl)
Chk 'guest-loaded' ([int]$a.webviews -ge 1) ('webviews=' + $a.webviews)
Chk 'host-and-page-agree' ([string]$a.hostUrl -eq [string]$a.url) ('hostUrl=' + $a.hostUrl)
# The url must be a live service, not a placeholder the page wrote itself.
# The host asks the product over HTTP while it is still running: the shell kills
# its children on exit, so probing from this script would always see a dead port.
Chk 'product-answers-http' ([int]$a.http.code -eq 200 -and [int]$a.http.bytes -gt 500) ('status=' + $a.http.code + ' bytes=' + $a.http.bytes)
Start-Sleep -Milliseconds 1500
$after = @(Get-Process -Name 'int_cli' -ErrorAction SilentlyContinue).Count
Chk 'product-stopped-with-shell' ($after -le $before) ('before=' + $before + ' after=' + $after)
if ($fail -eq 0) { Write-Output 'APP-LAUNCH PASS'; exit 0 } else { Write-Output ('APP-LAUNCH FAIL ' + $fail); exit 1 }
