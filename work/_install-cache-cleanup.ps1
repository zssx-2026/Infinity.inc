$un = "$env:LOCALAPPDATA\Programs\Infinity.Inc\Infinity Studio\Uninstall.exe"
$cacheFile = "$env:ProgramFiles\Infinity\Installer\InfinityStudio\InfinityStudio_1.0.0-pre8_win64_setup.exe"
$appDir = "$env:LOCALAPPDATA\Programs\Infinity.Inc\Infinity Studio"
Start-Process -FilePath $un -ArgumentList '/S' -Verb RunAs
$ok = $false
foreach ($i in 1..150) { Start-Sleep 2; if (-not (Test-Path $appDir) -and -not (Test-Path $cacheFile)) { $ok = $true; break } }
'uninstall: appdir-gone=' + (-not (Test-Path $appDir)) + ' cache-gone=' + (-not (Test-Path $cacheFile)) + ' parent-kept=' + (Test-Path "$env:ProgramFiles\Infinity\Installer")
'INSTALL-CACHE-CLEANUP ' + $(if ($ok) { 'PASS' } else { 'FAIL' })
