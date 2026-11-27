$ErrorActionPreference = 'Stop'
$dir = Join-Path $PSScriptRoot 'idm-dl2'
if (Test-Path $dir) { Remove-Item $dir -Recurse -Force }
New-Item -ItemType Directory -Path $dir | Out-Null
$log = Join-Path $PSScriptRoot 'idm-wire2.json'
if (Test-Path $log) { Remove-Item $log -Force }
$env:IDM_PROBE_LOG = $log
$env:IDM_PROBE_SIZE = '12582912'
$env:IDM_PROBE_RATE = '1048576'
$env:IDM_PROBE_DROP_AFTER = '524288'
$node = (Get-Command node).Source
$srv = Start-Process -FilePath $node -ArgumentList @((Join-Path $PSScriptRoot 'idm-wire-server.mjs')) -PassThru -WindowStyle Hidden
$port = 0
for ($i = 0; $i -lt 40; $i++) { Start-Sleep -Milliseconds 250; try { $j = Get-Content $log -Raw | ConvertFrom-Json; if ($j.state -eq 'listening') { $port = [int]$j.port; break } } catch { } }
if ($port -eq 0) { $srv.Kill(); throw 'no server' }
Write-Output ('server port=' + $port)
$url = 'http://127.0.0.1:' + $port + '/idm-probe2.bin'
$idm = 'D:\program\Internet Download Manager\IDMan.exe'
$p = Start-Process -FilePath $idm -ArgumentList @('/d', $url, '/p', $dir, '/f', 'idm-probe2.bin', '/q') -PassThru
Write-Output ('idm pid=' + $p.Id)
for ($k = 0; $k -lt 6; $k++) {
  Start-Sleep -Seconds 2
  $names = (Get-ChildItem $dir -File | ForEach-Object { $_.Name + ':' + $_.Length }) -join ' | '
  Write-Output ('t+' + (($k + 1) * 2) + 's files=' + $names)
}
$target = Join-Path $dir 'idm-probe2.bin'
for ($i = 0; $i -lt 120; $i++) { Start-Sleep -Milliseconds 500; if ((Test-Path $target) -and ((Get-Item $target).Length -eq 12582912)) { break } }
try { Invoke-WebRequest -Uri ('http://127.0.0.1:' + $port + '/__finish') -UseBasicParsing -TimeoutSec 10 | Out-Null } catch { }
Start-Sleep -Seconds 1
if (-not $srv.HasExited) { $srv.Kill() }
Write-Output ('final=' + (Test-Path $target) + ' bytes=' + (if (Test-Path $target) { (Get-Item $target).Length } else { 0 }))
Write-Output ('log=' + $log)
