# qa19-electron-install.ps1 - silent-install the two pre8 Electron setups, prove
# the per-file integrity block verifies in the install tree, then uninstall.
$ErrorActionPreference = 'Stop'
[Console]::OutputEncoding = [System.Text.Encoding]::UTF8
$root = Split-Path -Parent $PSScriptRoot
$rel  = Join-Path $root 'cpp\release\v1.0pre8'
$apps = @(
  @{ name = 'Infinity Studio'; pkg = 'InfinityStudio' },
  @{ name = 'Infinity Server'; pkg = 'InfinityServer' }
)
$base = Join-Path $env:LOCALAPPDATA 'Programs\Infinity.Inc'
$fail = 0
foreach ($a in $apps) {
  $setup = Join-Path $rel ($a.pkg + '_1.0.0-pre8_win64_setup.exe')
  $dir   = Join-Path $base $a.name
  '== ' + $a.name
  Remove-Item -Force -Recurse $dir -ErrorAction SilentlyContinue
  if (-not (Test-Path $setup)) { '  FAIL no setup: ' + $setup; $fail++; continue }
  '  setup  ' + (Get-Item $setup).Length + ' B'
  $p = Start-Process -FilePath $setup -ArgumentList '/S' -PassThru -Wait -WindowStyle Hidden
  '  install exit=' + $p.ExitCode
  if ($p.ExitCode -ne 0) { '  FAIL install exit'; $fail++; continue }
  if (-not (Test-Path -LiteralPath (Join-Path $dir 'integrity.json'))) { '  FAIL no integrity.json in install tree'; $fail++; continue }
  # independent second pass: re-hash the installed tree against integrity.json
  & powershell.exe -NoProfile -ExecutionPolicy Bypass -File (Join-Path $root 'tools\verify-integrity.ps1') -Root $dir -Manifest (Join-Path $dir 'integrity.json') -LogPath (Join-Path $dir 'integrity-audit.log') | Out-Null
  $ver = (Get-Content (Join-Path $dir 'integrity-audit.log') -ErrorAction SilentlyContinue | Select-String -Pattern 'VERIFIED ').Line
  $marker = Test-Path -LiteralPath (Join-Path $dir 'integrity.ok')
  '  audit   ' + $ver + ' marker=' + $marker
  if ($ver -notmatch 'VERIFIED ok=(\d+) bad=0' -or -not $marker -or $Matches[1] -eq '0') { '  FAIL integrity audit'; $fail++ }
  # installer's own post-install pass must also have passed
  $own = (Get-Content (Join-Path $dir 'integrity.log') -ErrorAction SilentlyContinue | Select-String -Pattern 'VERIFIED ').Line
  if ($own) { '  install  ' + $own; if ($own -notmatch 'bad=0') { '  FAIL installer integrity'; $fail++ } } else { '  FAIL installer integrity.log missing'; $fail++ }
  $u = Start-Process -FilePath (Join-Path $dir 'Uninstall.exe') -ArgumentList '/S' -PassThru -WindowStyle Hidden
  $gone = $false
  for ($i = 0; $i -lt 40; $i++) { Start-Sleep -Seconds 2; if (-not (Test-Path $dir)) { $gone = $true; break } }
  if (-not $gone) { Wait-Process -Id $u.Id -Timeout 60 -ErrorAction SilentlyContinue; if (-not (Test-Path $dir)) { $gone = $true } }
  '  uninstall gone=' + $gone
  if (-not $gone) { '  FAIL uninstall'; $fail++ }
}
'QA19ELECTRON ' + $(if ($fail -eq 0) { 'PASS' } else { 'FAIL ' + $fail })
exit $fail
