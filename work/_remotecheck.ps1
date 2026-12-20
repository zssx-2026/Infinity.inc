$payload = "protocol=https" + [char]10 + "host=github.com" + [char]10 + [char]10
$out = $payload | git credential fill
$pw = ($out | Where-Object { $_ -like "password=*" } | Select-Object -First 1)
if (-not $pw) { "NO-TOKEN"; exit 1 }
$tok = $pw.Substring(9)
$h = @{ Authorization = "token " + $tok; Accept = "application/vnd.github+json" }
# local
$local = @{}
Get-ChildItem "cpp\release\v1.0pre8\portable\*.zip" | ForEach-Object { $local[$_.Name] = $_.Length }
Get-ChildItem "cpp\release\v1.0pre8\*.exe" | ForEach-Object { $local[$_.Name] = $_.Length }
"local-count=" + $local.Count
# remote
foreach ($repo in @("Infinity-Studio","Infinity-Cloud","InfinityPackageManager","Infinity-Toolbox","Infinity-Server")) {
  $rel = Invoke-RestMethod -Uri ("https://api.github.com/repos/zssx-2026/" + $repo + "/releases/tags/v1.0.0-pre8") -Headers $h -TimeoutSec 30
  foreach ($a in $rel.assets) {
    $match = if ($local.ContainsKey($a.name)) { if ($local[$a.name] -eq $a.size) { "SIZE-OK" } else { "SIZE-DIFF local=" + $local[$a.name] } } else { "NOT-LOCAL" }
    "{0} {1} size={2} created={3} {4}" -f $repo, $a.name, $a.size, $a.created_at, $match
  }
}