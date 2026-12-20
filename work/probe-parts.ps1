[Console]::OutputEncoding=[Text.Encoding]::UTF8
$ErrorActionPreference='Stop'
Set-Location 'D:\dev\DeepSeekHarnessWorkspace\Infinity.inc'
$root = (Get-Location).Path
$dir = Join-Path $root 'shell\build\inc_gui-win32-x64'
$app = Join-Path $dir 'resources\app'
if (-not (Test-Path $dir)) { throw ('no shell dir: ' + $dir) }
# the probe runs the sources on disk, chrome included: the parts live beside shell.js
Copy-Item -Force (Join-Path $root 'shell\main.js') (Join-Path $app 'main.js')
Copy-Item -Force (Join-Path $root 'shell\preload.js') (Join-Path $app 'preload.js')
Copy-Item -Force (Join-Path $root 'shell\downloads.js') (Join-Path $app 'downloads.js')
$srcUi = Join-Path $root 'work\webview2\ui'
$dstUi = Join-Path $app 'ui'
# robocopy is not on PATH in this shell; mirror by replacing the tree outright
if (Test-Path $dstUi) { Remove-Item -Recurse -Force $dstUi }
Copy-Item -Recurse -Force $srcUi $dstUi
$json = Join-Path $root 'work\parts-probe.json'
Remove-Item -Force $json -ErrorAction SilentlyContinue
$env:INFINITY_SHELL_PROBE = '1'
$env:INFINITY_SHELL_PROBE_FILE = $json
$env:INFINITY_SHELL_PROBE_PARTS = '1'
Remove-Item Env:\INFINITY_SHELL_PROBE_DL -ErrorAction SilentlyContinue
Remove-Item Env:\INFINITY_SHELL_PROBE_PNG -ErrorAction SilentlyContinue
$p = Start-Process -WindowStyle Hidden -FilePath (Join-Path $dir 'inc_gui.exe') -PassThru
$p.WaitForExit(180000) | Out-Null
Remove-Item Env:INFINITY_SHELL_PROBE, Env:INFINITY_SHELL_PROBE_FILE, Env:INFINITY_SHELL_PROBE_PARTS -ErrorAction SilentlyContinue
$pass = 0; $fail = 0
function Check($name, $cond, $extra) {
  if ($cond) { $script:pass++; Write-Output ('PASS ' + $name + ' :: ' + $extra) }
  else { $script:fail++; Write-Output ('FAIL ' + $name + ' :: ' + $extra) }
}
if (-not (Test-Path $json)) { Write-Output 'no probe file'; exit 1 }
$j = Get-Content $json -Raw -Encoding UTF8 | ConvertFrom-Json
$d = $j.partsProbe
if (-not $d) { Write-Output ('no parts section: ' + (Get-Content $json -Raw -Encoding UTF8)); exit 1 }
if ($d.error) { Write-Output ('probe error: ' + $d.error); exit 1 }
foreach ($e in @($d.errors)) { if ($e) { Write-Output ('CONSOLE ' + $e) } }
$steps = @{}
foreach ($s in $d.steps) { $steps[$s.step] = $s.v }
$boot = $steps['boot']; $hist = $steps['history']; $dl = $steps['downloads']; $menu = $steps['menu']; $pz = $steps['playzone']
Check 'core-published' ($boot.core -eq $true) ('core=' + $boot.core)
Check 'history-page-rendered' (($hist.internal -ge 1) -and ($hist.waiting -eq 0)) ('internal=' + $hist.internal + ' waiting=' + $hist.waiting)
Check 'pages-part-loaded' ($hist.loaded -contains 'pages') ('loaded=' + ($hist.loaded -join ','))
foreach ($k in @('history','downloads','menu','playzone')) { if ($steps.ContainsKey($k)) { foreach ($x in @($steps[$k].errs)) { if ($x) { Write-Output ('ERRSTACK ' + $k + ' :: ' + $x) } } } }
Check 'downloads-panel-open' ($dl.dlOpen -eq $true) ('open=' + $dl.dlOpen)
Check 'downloads-part-loaded' ($dl.loaded -contains 'downloads') ('loaded=' + ($dl.loaded -join ','))
Check 'menu-open' ($menu.menuOpen -eq $true) ('open=' + $menu.menuOpen)
Check 'dialogs-part-loaded' ($menu.loaded -contains 'dialogs') ('loaded=' + ($menu.loaded -join ','))
Check 'playzone-open' ($pz.pzOpen -eq $true) ('open=' + $pz.pzOpen)
Check 'playzone-part-loaded' ($pz.loaded -contains 'playzone') ('loaded=' + ($pz.loaded -join ','))
Check 'anim-not-loaded' (-not ($pz.loaded -contains 'anim')) ('loaded=' + ($pz.loaded -join ','))
Check 'no-part-error' ([string]::IsNullOrEmpty([string]$pz.partError)) ('partError=' + $pz.partError)
$srcs = @($pz.scripts)
$uniq = @($srcs | Sort-Object -Unique)
Check 'each-part-tag-once' ($srcs.Count -eq $uniq.Count) ('tags=' + $srcs.Count + ' unique=' + $uniq.Count + ' srcs=' + ($srcs -join ','))
$core = Join-Path $app 'ui\assets\js\shell.js'
$coreLen = (Get-Item $core).Length
Check 'core-smaller-than-before' ($coreLen -lt 110000) ('core=' + $coreLen + ' B')
$partFiles = @(Get-ChildItem (Join-Path $app 'ui\assets\js\parts') -Filter *.js -ErrorAction SilentlyContinue)
Check 'six-parts-staged' ($partFiles.Count -eq 6) ('parts=' + $partFiles.Count + ' bytes=' + (($partFiles | Measure-Object Length -Sum).Sum))
Write-Output ('PARTS-PASS ' + $pass + '/' + ($pass + $fail))
if ($fail -gt 0) { exit 1 }
