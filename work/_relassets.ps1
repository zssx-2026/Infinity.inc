$payload = "protocol=https" + [char]10 + "host=github.com" + [char]10 + [char]10
$out = $payload | git credential fill
$pw = ($out | Where-Object { $_ -like "password=*" } | Select-Object -First 1)
if (-not $pw) { "NO-TOKEN"; exit 1 }
$tok = $pw.Substring(9)
"token-length=" + $tok.Length
$h = @{ Authorization = "token " + $tok; Accept = "application/vnd.github+json" }
foreach ($repo in @("Infinity-Studio","Infinity-Cloud","InfinityPackageManager","Infinity-Toolbox","Infinity-Server")) {
  try {
    $rel = Invoke-RestMethod -Uri ("https://api.github.com/repos/zssx-2026/" + $repo + "/releases/tags/v1.0.0-pre8") -Headers $h -TimeoutSec 30
    "== " + $repo + " id=" + $rel.id
    foreach ($a in $rel.assets) { "   " + $a.name + " " + $a.size + " id=" + $a.id }
  } catch { "== " + $repo + " ERR " + $_.Exception.Message }
}