Add-Type -AssemblyName System.Security
$base='https://github.com/zssx-2026/Infinity-Studio/releases/download/v1.0.0-pre8/'
$tmp=Join-Path $env:TEMP ('sumcheck-'+(Get-Random)); New-Item -ItemType Directory $tmp -Force | Out-Null
(New-Object Net.WebClient).DownloadFile($base+'SHA256SUMS.txt', (Join-Path $tmp 'SHA256SUMS.txt'))
(New-Object Net.WebClient).DownloadFile($base+'SHA256SUMS.txt.sig', (Join-Path $tmp 'SHA256SUMS.txt.sig'))
$content=[System.IO.File]::ReadAllBytes((Join-Path $tmp 'SHA256SUMS.txt'))
'remote-sums-bytes=' + $content.Length
$cms=New-Object System.Security.Cryptography.Pkcs.ContentInfo($content)
$check=New-Object System.Security.Cryptography.Pkcs.SignedCms($cms)
$check.Decode([System.IO.File]::ReadAllBytes((Join-Path $tmp 'SHA256SUMS.txt.sig')))
try { $check.CheckSignature($true); 'REMOTE-CHECK=OK subject=' + $check.SignerCertificate.Subject } catch { 'REMOTE-CHECK=FAIL ' + $_.Exception.Message }
$h=(Get-FileHash (Join-Path $tmp 'SHA256SUMS.txt') -Algorithm SHA256).Hash.ToLower()
'remote-sums-sha=' + $h
Remove-Item $tmp -Recurse -Force