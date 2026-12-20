Add-Type -AssemblyName System.Security
# 重签 SHA256SUMS.txt → SHA256SUMS.txt.sig（attached CMS，显式 SHA256+IssuerAndSerialNumber）
# 修复三层历史 bug：1) ContentInfo($arr) 数组展开；2) 本机 SignedCms 无 AddSigner（须 ComputeSignature(CmsSigner)）；
# 3) 验签不能只 CheckSignature（attached 天然自洽），须比对嵌入内容与现行文件逐字节一致。
# 4) CmsSigner 默认 digest=sha1，必须显式置 SHA256 OID。
$ErrorActionPreference = 'Stop'
$sumsPath = (Resolve-Path 'cpp\release\v1.0pre8\SHA256SUMS.txt').Path
$sigPath = $sumsPath + '.sig'
$content = [System.IO.File]::ReadAllBytes($sumsPath)
$cert = Get-ChildItem Cert:\CurrentUser\My | Where-Object { $_.Thumbprint -eq '3C626CCE1DFA8833F844BA176DB1922B7B4069C2' }
if (-not $cert) { 'NO_CERT'; exit 3 }
$ci = [System.Security.Cryptography.Pkcs.ContentInfo]::new($content)
$signer = [System.Security.Cryptography.Pkcs.CmsSigner]::new($cert)
$signer.SignerIdentifierType = [System.Security.Cryptography.Pkcs.SubjectIdentifierType]::IssuerAndSerialNumber
$signer.DigestAlgorithm = [System.Security.Cryptography.Oid]::new('2.16.840.1.101.3.4.2.1')
$signed = [System.Security.Cryptography.Pkcs.SignedCms]::new($ci, $false)
$signed.ComputeSignature($signer)
[System.IO.File]::WriteAllBytes($sigPath, $signed.Encode())
'SIGNED bytes=' + (Get-Item $sigPath).Length
$check = [System.Security.Cryptography.Pkcs.SignedCms]::new()
$check.Decode([System.IO.File]::ReadAllBytes($sigPath))
$emb = $check.ContentInfo.Content
$equal = ($emb.Length -eq $content.Length)
if ($equal) { for ($i = 0; $i -lt $content.Length; $i++) { if ($emb[$i] -ne $content[$i]) { $equal = $false; break } } }
$hasSigLine = [System.Text.Encoding]::UTF8.GetString($emb) -match 'SHA256SUMS\.txt\.sig'
$digest = if ($check.SignerInfos.Count -gt 0) { $check.SignerInfos[0].DigestAlgorithm.FriendlyName } else { 'NONE' }
try { $check.CheckSignature($false); $ok = 'CHECK=OK' } catch { $ok = 'CHECK=FAIL ' + $_.Exception.Message }
$subj = if ($check.Certificates.Count -gt 0) { $check.Certificates[0].Subject } else { 'NO-CERT' }
Write-Output ('VERIFY embeddedLen=' + $emb.Length + ' sumsLen=' + $content.Length + ' contentEqual=' + $equal + ' hasSigLine=' + $hasSigLine + ' digest=' + $digest + ' subject=' + $subj)
Write-Output $ok
# 断言：内容逐字节一致 + 排除 .sig 自指行 + SHA256 + 证书链验证通过 + 证书=Infinity.Inc
if (-not $equal) { 'FAIL-CONTENT'; exit 1 }
if ($hasSigLine) { 'FAIL-SELFREF'; exit 1 }
if ($digest -ne 'sha256') { 'FAIL-DIGEST ' + $digest; exit 1 }
if ($ok -ne 'CHECK=OK') { 'FAIL-CHECK'; exit 1 }
if ($subj -notmatch 'CN=Infinity\.Inc') { 'FAIL-SUBJECT ' + $subj; exit 1 }
'SIGN-VERIFY-PASS'
