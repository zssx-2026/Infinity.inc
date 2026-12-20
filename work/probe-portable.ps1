<#
  Portable-package probe: proves the zipped tree runs without being installed.

  The portable layout is the installer's own: native faces in the folder root,
  the Electron shell one level down in <prefix>_shell/. shell/main.js
  findServer() resolves "<prefix>_cli.exe" through its "here/.." candidate, so
  the only honest way to prove the layout is to launch the window from inside
  that tree and ask the product over HTTP while it is still alive.

  usage: probe-portable.ps1 -Portable <folder> -Prefix inc [-Product int_cli]
#>
param(
  [Parameter(Mandatory=$true)][string]$Portable,
  [Parameter(Mandatory=$true)][string]$Prefix,
  [string]$Product = 'int_cli',
  [string]$AppId = 'int'
)
$ErrorActionPreference='Stop'
$root = Split-Path -Parent $PSScriptRoot
if (-not [System.IO.Path]::IsPathRooted($Portable)) { $Portable = Join-Path $root $Portable }
$exe = Join-Path $Portable ($Prefix + '_shell\' + $Prefix + '_window.exe')
if (-not (Test-Path $exe)) { Write-Output ('PORTABLE FAIL missing-exe ' + $exe); exit 1 }
$cli = Join-Path $Portable ($Prefix + '_cli.exe')
if (-not (Test-Path $cli)) { Write-Output ('PORTABLE FAIL missing-cli ' + $cli); exit 1 }
$out = Join-Path $PSScriptRoot 'portable-probe.json'
if (Test-Path $out) { Remove-Item $out -Force }
$before = @(Get-Process -Name $Product -ErrorAction SilentlyContinue).Count
$profileDir = Join-Path $PSScriptRoot ('portable-profile-' + $Prefix)
if (Test-Path $profileDir) { Remove-Item $profileDir -Recurse -Force }
$env:INFINITY_SHELL_PROBE='1'
$env:INFINITY_SHELL_PROBE_FILE=$out
$env:INFINITY_SHELL_PROBE_APPS='1'
$env:INFINITY_SHELL_PROBE_PROFILE=$profileDir
# probeApps() defaults to the Toolbox card; a portable tree must ask for its own
# prefix, otherwise the probe reports "not installed" for the wrong product.
$env:INFINITY_SHELL_PROBE_APP_ID=$AppId
foreach ($n in 'NTP','KEYS','HISTORY','ABOUT','EXIT','PAGES','SESSION_SAVE','SESSION_READ','QUERY','APP','DL','PARTS','PLAYZONE','DOWNLOADS','REOPEN','SHORTCUTS','SEARCH','SETTINGS','LIBRARY','TOOLBAR','READER','UIACTIONS') { Remove-Item ('Env:\INFINITY_SHELL_PROBE_' + $n) -ErrorAction SilentlyContinue }
$p = Start-Process -FilePath $exe -PassThru -WindowStyle Hidden
if (-not $p.WaitForExit(180000)) { $p.Kill(); Write-Output 'PORTABLE FAIL timeout'; exit 1 }
if (-not (Test-Path $out)) { Write-Output 'PORTABLE FAIL no-probe-file'; exit 1 }
$j = [System.IO.File]::ReadAllText($out,[System.Text.Encoding]::UTF8) | ConvertFrom-Json
$a = $j.apps
$fail = 0
function Chk($n,$ok,$v){ if($ok){Write-Output ('PASS ' + $n + ' ' + $v)}else{Write-Output ('FAIL ' + $n + ' ' + $v); $script:fail++} }
Chk 'window-exe-ran' ($null -ne $j) ('file=' + (Split-Path -Leaf $exe))
Chk 'product-url-loopback' (([string]$a.url) -match '^http://127\.0\.0\.1:\d+/$') ('url=' + $a.url)
Chk 'no-launch-error' ([string]::IsNullOrEmpty([string]$a.error)) ('error=' + $a.error)
Chk 'not-still-pending' ($a.pending -eq $false) ('pending=' + $a.pending)
Chk 'process-alive' ($a.procAlive -eq $true) ('procAlive=' + $a.procAlive)
Chk 'guest-loaded' ([int]$a.webviews -ge 1) ('webviews=' + $a.webviews)
Chk 'host-and-page-agree' ([string]$a.hostUrl -eq [string]$a.url) ('hostUrl=' + $a.hostUrl)
Chk 'product-answers-http' ([int]$a.http.code -eq 200 -and [int]$a.http.bytes -gt 500) ('status=' + $a.http.code + ' bytes=' + $a.http.bytes)
Start-Sleep -Milliseconds 1500
$after = @(Get-Process -Name $Product -ErrorAction SilentlyContinue).Count
Chk 'product-stopped-with-shell' ($after -le $before) ('before=' + $before + ' after=' + $after)
if ($fail -eq 0) { Write-Output ('PORTABLE PASS ' + $Prefix); exit 0 } else { Write-Output ('PORTABLE FAIL ' + $fail); exit 1 }
