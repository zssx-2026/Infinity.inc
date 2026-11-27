$ErrorActionPreference = 'Continue'
Set-Location 'D:\dev\DeepSeekHarnessWorkspace\Infinity.inc'
$log = 'work\package18.log'
"=== wait for memory (18th) $(Get-Date -Format o)" | Out-File -FilePath $log -Encoding utf8
$deadline = (Get-Date).AddMinutes(90)
while ((Get-Date) -lt $deadline) {
  $free = [math]::Round((Get-CimInstance Win32_OperatingSystem).FreePhysicalMemory / 1024, 0)
  "wait freeMB=$free $(Get-Date -Format HH:mm:ss)" | Out-File -FilePath $log -Append -Encoding utf8
  if ($free -ge 1300) { break }
  Start-Sleep -Seconds 45
}
$free = [math]::Round((Get-CimInstance Win32_OperatingSystem).FreePhysicalMemory / 1024, 0)
"=== packaging start freeMB=$free $(Get-Date -Format o)" | Out-File -FilePath $log -Append -Encoding utf8
if ($free -lt 1300) { "GAVE-UP freeMB=$free" | Out-File -FilePath $log -Append -Encoding utf8; exit 2 }
& powershell.exe -NoProfile -ExecutionPolicy Bypass -File work/package-components18.ps1 2>&1 | Out-File -FilePath $log -Append -Encoding utf8
"=== packaging exit=$LASTEXITCODE $(Get-Date -Format o)" | Out-File -FilePath $log -Append -Encoding utf8
exit $LASTEXITCODE
