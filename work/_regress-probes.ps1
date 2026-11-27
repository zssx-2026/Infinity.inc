$ErrorActionPreference = 'Continue'
$probes = @(
  'probe-parts.ps1','probe-shortcuts.ps1','probe-toolbar.ps1','probe-settings.ps1',
  'probe-search.ps1','probe-library.ps1','probe-internal.ps1','probe-shell-seg.ps1'
)
foreach ($p in $probes) {
  $path = Join-Path 'work' $p
  $out = & powershell.exe -NoProfile -ExecutionPolicy Bypass -File $path 2>&1
  $code = $LASTEXITCODE
  $verdict = ($out | Select-String -Pattern 'PASS|FAIL' | Select-Object -Last 1)
  Write-Output ("=== " + $p + " exit=" + $code + " :: " + ($verdict -replace '\s+',' '))
}
