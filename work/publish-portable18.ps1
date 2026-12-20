[Console]::OutputEncoding=[Text.Encoding]::UTF8
$ErrorActionPreference='Continue'
Set-Location 'D:\dev\DeepSeekHarnessWorkspace\Infinity.inc'
$log = 'work\publish-portable18.log'
'=== publish portable (18th) ' + (Get-Date -Format o) | Out-File -FilePath $log -Encoding utf8
$payload = 'protocol=https' + [char]10 + 'host=github.com' + [char]10 + [char]10
$out = $payload | git credential fill 2>$null
$tok = ''
foreach ($line in $out) { if ($line -like 'password=*') { $tok = $line.Substring(9).Trim() } }
if (-not $tok) { 'NO TOKEN' | Out-File -FilePath $log -Append -Encoding utf8; exit 1 }
$env:GH_TOKEN = $tok
('token-length=' + $tok.Length) | Out-File -FilePath $log -Append -Encoding utf8
& node tools/publish-portable.mjs --tag v1.0.0-pre8 2>&1 | Out-File -FilePath $log -Append -Encoding utf8
('publish exit=' + $LASTEXITCODE) | Out-File -FilePath $log -Append -Encoding utf8
exit $LASTEXITCODE
