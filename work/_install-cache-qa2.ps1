$ErrorActionPreference = 'Continue'
$setup = 'D:\dev\DeepSeekHarnessWorkspace\Infinity.inc\cpp\release\v1.0pre8\InfinityStudio_1.0.0-pre8_win64_setup.exe'
$cacheFile = "$env:ProgramFiles\Infinity\Installer\InfinityStudio\InfinityStudio_1.0.0-pre8_win64_setup.exe"
$appDir = "$env:LOCALAPPDATA\Programs\Infinity.Inc\Infinity Studio"
Start-Process -FilePath $setup -ArgumentList '/S' -Verb RunAs
$ok = $false
foreach ($i in 1..150) { Start-Sleep 2; if ((Get-Item $cacheFile -ErrorAction SilentlyContinue) -and (Test-Path "$appDir\InfinityStudio.exe")) { $ok = $true; break } }
'install: cache=' + (Test-Path $cacheFile) + ' size=' + (Get-Item $cacheFile -ErrorAction SilentlyContinue).Length + ' appdir=' + (Test-Path "$appDir\InfinityStudio.exe")
'INSTALL-CACHE-COPY ' + $(if ($ok) { 'PASS' } else { 'BLOCKED-OR-FAIL' })
if ($ok) {
  $un = Join-Path $appDir 'Uninstall.exe'
  Start-Process -FilePath $un -ArgumentList '/S' -Verb RunAs
  $ok2 = $false
  foreach ($i in 1..150) { Start-Sleep 2; if (-not (Test-Path $appDir) -and -not (Test-Path $cacheFile)) { $ok2 = $true; break } }
  'uninstall: cache-gone=' + (-not (Test-Path $cacheFile)) + ' appdir-gone=' + (-not (Test-Path $appDir))
  'INSTALL-CACHE-CLEANUP ' + $(if ($ok2) { 'PASS' } else { 'FAIL' })
}
