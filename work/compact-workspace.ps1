# 工作区瘦身：随时可跑。git 收包 + NTFS 压缩 + 清理临时产物，不动源码与发布产物本体。
$ErrorActionPreference = 'SilentlyContinue'
$root = Split-Path -Parent $PSScriptRoot
Set-Location $root

Write-Host '== git gc =='
git gc --prune=now --quiet
Write-Host ('git 体积: ' + [math]::Round(((Get-ChildItem .git -Recurse -File | Measure-Object Length -Sum).Sum / 1MB), 1) + ' MB')

Write-Host '== NTFS 压缩 =='
foreach ($d in @('cpp\release', 'shell\build', 'work', 'InfinityServer', 'InfinityStudio', 'infinity-os')) {
  if (Test-Path $d) { compact.exe /c /s /i /f /q $d | Out-Null }
}

Write-Host '== 清理中间产物 =='
foreach ($d in @('cpp\build\installer-stage', 'cpp\build\portable-stage')) {
  if (Test-Path $d) { Remove-Item $d -Recurse -Force }
}
Get-ChildItem work -Filter *.tmp -File | Remove-Item -Force
Get-ChildItem work -Filter *.log -File | Where-Object { $_.Length -gt 5MB } | Remove-Item -Force

Write-Host '== 结果 =='
$sum = (Get-ChildItem . -Recurse -File -Force | Measure-Object Length -Sum).Sum
Write-Host ('工作区: ' + [math]::Round($sum / 1GB, 2) + ' GB')
