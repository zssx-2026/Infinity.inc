$ErrorActionPreference = 'Stop'
$root = (Get-Location).Path + '\'
$targets = @(
  'shell/build/inc_gui-win32-ia32',
  'shell/build/inx_gui-win32-ia32',
  'shell/build/ipm_gui-win32-ia32',
  'shell/build/ipmx_gui-win32-ia32',
  'shell/build/int_gui-win32-ia32',
  'shell/build/intx_gui-win32-ia32',
  'cpp/build/portable-stage',
  'cpp/build/installer-stage',
  'ITB Tools.retired-20261025-135716',
  '%SystemDrive%'
)
$targets += (Get-ChildItem work -Directory -Filter 'probe-*-profile' -ErrorAction SilentlyContinue | ForEach-Object { 'work/' + $_.Name })
$before = [math]::Round((Get-PSDrive C).Free/1MB)
foreach ($t in $targets) {
  $full = [IO.Path]::GetFullPath((Join-Path (Get-Location).Path $t))
  if (-not $full.StartsWith($root)) { Write-Output ('SKIP-OUTSIDE ' + $t); continue }
  if (-not (Test-Path -LiteralPath $full)) { Write-Output ('SKIP-ABSENT ' + $t); continue }
  $mb = [math]::Round((Get-ChildItem -LiteralPath $full -Recurse -Force -File -ErrorAction SilentlyContinue | Measure-Object Length -Sum).Sum/1MB)
  Remove-Item -LiteralPath $full -Recurse -Force
  if (Test-Path -LiteralPath $full) { Write-Output ('FAIL ' + $t) } else { Write-Output ('DELETED {0} {1} MB' -f $t, $mb) }
}
$after = [math]::Round((Get-PSDrive C).Free/1MB)
Write-Output ('freed_MB=' + ($after - $before) + ' freeMB_before=' + $before + ' freeMB_after=' + $after)
$tot = (Get-ChildItem -Recurse -Force -File -ErrorAction SilentlyContinue | Measure-Object Length -Sum).Sum
Write-Output ('TOTAL_GB=' + [math]::Round($tot/1GB, 2))
