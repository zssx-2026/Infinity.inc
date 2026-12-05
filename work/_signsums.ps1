Add-Type -AssemblyName System.Security
$sumsPath = (Resolve-Path 'cpp\release\v1.0pre8\SHA256SUMS.txt').Path
$sigPath = $sumsPath + '.sig'
$content = [System.IO.File]::ReadAllBytes($sumsPath)
$cert = Get-ChildItem Cert:\CurrentUser\My | Where-Object { $_.Thumbprint -eq '3C626CCE1DFA8833F844BA176DB1922B7B4069C2' }
if (-not $cert) { 'NO_CERT'; exit 3 }
$cms = New-Object System.Security.Cryptography.Pkcs.ContentInfo($content)
$signer = New-Object System.Security.Cryptography.Pkcs.SignerInfo($cert, $null, [System.Security.Cryptography.HashAlgorithmName]::SHA256)
$signed = New-Object System.Security.Cryptography.Pkcs.SignedCms($cms, $signer)
$signed.ComputeSignature()
[System.IO.File]::WriteAllBytes($sigPath, $signed.Encode())
'SIGNED bytes=' + (Get-Item $sigPath).Length
# 验签：ContentInfo 挂原文后 Decode + CheckSignature
$check = New-Object System.Security.Cryptography.Pkcs.SignedCms($cms)
$check.Decode([System.IO.File]::ReadAllBytes($sigPath))
try { $check.CheckSignature($true); 'CHECK=OK signer=' + $check.SignerCertificate.Subject } catch { 'CHECK=FAIL ' + $_.Exception.Message; exit 1 }