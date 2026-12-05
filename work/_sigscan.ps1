$ErrorActionPreference = 'Stop'
$Root = $args[0]
$dirs = Get-ChildItem -LiteralPath $Root -Directory
$total = 0; $valid = 0; $bad = 0
foreach ($d in $dirs) {
  $pes = Get-ChildItem -LiteralPath $d.FullName -Recurse -Filter *.exe
  $n = 0; $v = 0; $issues = @()
  foreach ($p in $pes) {
    $n++
    $s = Get-AuthenticodeSignature -LiteralPath $p.FullName
    if ($s.Status -eq 'Valid') { $v++ } else { $bad++; $issues += ($p.Name + ':' + $s.Status) }
  }
  $total += $n; $valid += $v
  $tag = if ($issues.Count -eq 0) { 'ALL-VALID' } else { ($issues | Select-Object -First 3 -Unique) -join ' ; ' }
  Write-Output ($d.Name + ' -> PE=' + $n + ' valid=' + $v + '  ' + $tag)
}
Write-Output ('TOTAL PE=' + $total + ' signedValid=' + $valid + ' bad=' + $bad)
if ($bad -eq 0) { Write-Output 'PORTABLE-SIGN-SMOKE PASS' } else { Write-Output 'PORTABLE-SIGN-SMOKE FAIL'; exit 1 }
