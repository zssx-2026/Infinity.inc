# _install-cache-qa.ps1 - prove the installer self-caches under
# %ProgramFiles%\Infinity\Installer\<name> and that uninstall removes it.
$ErrorActionPreference = 'Stop'
$setup = 'D:\dev\DeepSeekHarnessWorkspace\Infinity.inc\cpp\release\v1.0pre8\InfinityStudio_1.0.0-pre8_win64_setup.exe'
$cacheDir = "$env:ProgramFiles\Infinity\Installer\InfinityStudio"
$cacheFile = Join-Path $cacheDir 'InfinityStudio_1.0.0-pre8_win64_setup.exe'
$appDir = "$env:LOCALAPPDATA\Programs\Infinity.Inc\Infinity Studio"
$t = [guid]::NewGuid().ToString('N')
$act = New-ScheduledTaskAction -Execute $setup -Argument '/S'
Register-ScheduledTask -TaskName "ICQ-$t-install" -Action $act -RunLevel Highest | Out-Null
Start-ScheduledTask -TaskName "ICQ-$t-install"
$ok1 = $false
foreach ($i in 1..90) { Start-Sleep 2; if (-not (Get-ScheduledTask -TaskName "ICQ-$t-install").State.ToString().StartsWith('Run')) { if ((Get-Item $cacheFile -ErrorAction SilentlyContinue) -and (Test-Path "$appDir\InfinityStudio.exe")) { $ok1 = $true; break } } }
Unregister-ScheduledTask -TaskName "ICQ-$t-install" -Confirm:$false
'install: cache=' + (Test-Path $cacheFile) + ' size=' + (Get-Item $cacheFile -ErrorAction SilentlyContinue).Length + ' appdir=' + (Test-Path "$appDir\InfinityStudio.exe")
'INSTALL-CACHE-COPY ' + $(if ($ok1) { 'PASS' } else { 'FAIL' })
$un = Join-Path $appDir 'Uninstall.exe'
$act2 = New-ScheduledTaskAction -Execute $un -Argument '/S'
Register-ScheduledTask -TaskName "ICQ-$t-remove" -Action $act2 -RunLevel Highest | Out-Null
Start-ScheduledTask -TaskName "ICQ-$t-remove"
$ok2 = $false
foreach ($i in 1..90) { Start-Sleep 2; if (-not (Get-ScheduledTask -TaskName "ICQ-$t-remove").State.ToString().StartsWith('Run')) { if (-not (Test-Path $appDir) -and -not (Test-Path $cacheFile)) { $ok2 = $true; break } } }
Unregister-ScheduledTask -TaskName "ICQ-$t-remove" -Confirm:$false
'uninstall: cache-gone=' + (-not (Test-Path $cacheFile)) + ' appdir-gone=' + (-not (Test-Path $appDir))
'INSTALL-CACHE-CLEANUP ' + $(if ($ok2) { 'PASS' } else { 'FAIL' })
