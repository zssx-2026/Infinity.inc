param([string]$Root, [string]$Manifest, [string]$LogPath)
$ErrorActionPreference = 'Continue'
$lines = New-Object System.Collections.Generic.List[string]
$ok = 0
$bad = 0
$count = 0
$marker = Join-Path $Root 'integrity.ok'
if (Test-Path -LiteralPath $marker) { Remove-Item -LiteralPath $marker -Force -ErrorAction SilentlyContinue }
try {
  $json = [System.IO.File]::ReadAllText($Manifest, [System.Text.Encoding]::UTF8) | ConvertFrom-Json
  $entries = @($json.files)
  $count = $entries.Count
  $sha = [System.Security.Cryptography.SHA256]::Create()
  foreach ($e in $entries) {
    $p = Join-Path $Root $e.path
    if (-not (Test-Path -LiteralPath $p -PathType Leaf)) { $bad++; $lines.Add("BAD $($e.path) missing"); continue }
    $len = (Get-Item -LiteralPath $p).Length
    if ($len -ne $e.bytes) { $bad++; $lines.Add("BAD $($e.path) size=$len want=$($e.bytes)"); continue }
    $fs = [System.IO.File]::OpenRead($p)
    try { $hex = [System.BitConverter]::ToString($sha.ComputeHash($fs)).Replace('-', '').ToLower() } finally { $fs.Dispose() }
    if ($hex -ne $e.sha256) { $bad++; $lines.Add("BAD $($e.path) sha256=$hex want=$($e.sha256)"); continue }
    $ok++
    $lines.Add("OK $($e.path)")
  }
  $sha.Dispose()
} catch { $bad++; $lines.Add("ERROR $($_.Exception.Message)") }
$lines.Add("VERIFIED ok=$ok bad=$bad count=$count")
$dir = Split-Path -Parent $LogPath
if ($dir -and -not (Test-Path -LiteralPath $dir)) { New-Item -ItemType Directory -Path $dir -Force | Out-Null }
[System.IO.File]::WriteAllLines($LogPath, $lines.ToArray(), (New-Object System.Text.UTF8Encoding($false)))
if ($bad -eq 0 -and $ok -gt 0 -and $ok -eq $count) { Set-Content -LiteralPath $marker -Value "verified $ok files" -Encoding ASCII; exit 0 }
exit 1
