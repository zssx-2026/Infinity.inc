$ErrorActionPreference = 'Stop'
$dir = 'work/backup-bundles'
$keep = @('_bundles-manifest.json')
$n = 0; $mb = 0
Get-ChildItem $dir -File | Where-Object { $keep -notcontains $_.Name } | ForEach-Object { $mb += [math]::Round($_.Length/1MB); Remove-Item -LiteralPath $_.FullName -Force; $n++ }
Write-Output ('bundle files removed=' + $n + ' ~' + $mb + 'MB')
