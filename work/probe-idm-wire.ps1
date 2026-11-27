$ErrorActionPreference = 'Stop'
$root = Split-Path -Parent $PSScriptRoot
$dir = Join-Path $PSScriptRoot 'idm-dl'
if (Test-Path $dir) { Remove-Item $dir -Recurse -Force }
New-Item -ItemType Directory -Path $dir | Out-Null
$log = Join-Path $PSScriptRoot 'idm-wire.json'
if (Test-Path $log) { Remove-Item $log -Force }
$env:IDM_PROBE_LOG = $log
$env:IDM_PROBE_SIZE = '33554432'
$node = (Get-Command node).Source
$srv = Start-Process -FilePath $node -ArgumentList @((Join-Path $PSScriptRoot 'idm-wire-server.mjs')) -PassThru -WindowStyle Hidden
$port = 0
for ($i = 0; $i -lt 40; $i++) {
  Start-Sleep -Milliseconds 250
  try { $j = Get-Content $log -Raw | ConvertFrom-Json; if ($j.state -eq 'listening') { $port = [int]$j.port; break } } catch { }
}
if ($port -eq 0) { $srv.Kill(); throw 'wire server did not start' }
Write-Output ('server port=' + $port)
$url = 'http://127.0.0.1:' + $port + '/idm-probe.bin'
$idm = 'D:\program\Internet Download Manager\IDMan.exe'
$args = @('/d', $url, '/p', $dir, '/f', 'idm-probe.bin', '/q')
$p = Start-Process -FilePath $idm -ArgumentList $args -PassThru
Write-Output ('idm pid=' + $p.Id)
$target = Join-Path $dir 'idm-probe.bin'
$done = $false
for ($i = 0; $i -lt 240; $i++) {
  Start-Sleep -Milliseconds 500
  if (Test-Path $target) { if ((Get-Item $target).Length -eq 33554432) { $done = $true; break } }
}
Write-Output ('downloaded=' + $done + ' exists=' + (Test-Path $target))
if (Test-Path $target) { Write-Output ('bytes=' + (Get-Item $target).Length) }
Start-Sleep -Seconds 1
try { Invoke-WebRequest -Uri ('http://127.0.0.1:' + $port + '/__finish') -UseBasicParsing -TimeoutSec 10 | Out-Null } catch { }
Start-Sleep -Seconds 1
if (-not $srv.HasExited) { $srv.Kill() }
if (Test-Path $target) {
  $h = (Get-FileHash $target -Algorithm SHA256).Hash
  Write-Output ('sha256=' + $h)
  $buf = [System.IO.File]::ReadAllBytes($target)
  $bad = -1
  for ($i = 0; $i -lt $buf.Length; $i++) { if ($buf[$i] -ne (($i * 31 + 7) -band 0xFF)) { $bad = $i; break } }
  Write-Output ('firstMismatch=' + $bad)
}
Write-Output ('log=' + $log)
if (-not $done) { exit 1 }
exit 0
