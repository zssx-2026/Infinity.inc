[Console]::OutputEncoding=[Text.Encoding]::UTF8
$ErrorActionPreference='Continue'
Set-Location 'D:\dev\DeepSeekHarnessWorkspace\Infinity.inc'
$log = 'work\finish18.log'
"=== publish (18th) $(Get-Date -Format o)" | Out-File -FilePath $log -Encoding utf8
& powershell.exe -NoProfile -ExecutionPolicy Bypass -File work/publish-components-pre18.ps1 2>&1 | Out-File -FilePath $log -Append -Encoding utf8
"=== publish exit=$LASTEXITCODE" | Out-File -FilePath $log -Append -Encoding utf8
if ($LASTEXITCODE -ne 0) { "STOP publish failed" | Out-File -FilePath $log -Append -Encoding utf8; exit 1 }
"=== deploy $(Get-Date -Format o)" | Out-File -FilePath $log -Append -Encoding utf8
& powershell.exe -NoProfile -ExecutionPolicy Bypass -File work/deploy-components.ps1 2>&1 | Out-File -FilePath $log -Append -Encoding utf8
"=== deploy exit=$LASTEXITCODE" | Out-File -FilePath $log -Append -Encoding utf8
$r = & curl.exe -s -o NUL -w '%{http_code} %{size_download}' https://infinity-downloads.pages.dev/api/components
"=== components probe $r" | Out-File -FilePath $log -Append -Encoding utf8
"=== done $(Get-Date -Format o)" | Out-File -FilePath $log -Append -Encoding utf8
exit 0
