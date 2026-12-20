$ErrorActionPreference='Stop'
$root = Split-Path -Parent $PSScriptRoot
$exe = Join-Path $root 'shell\build\inc_gui-win32-x64\inc_gui.exe'
if (-not (Test-Path $exe)) { throw ('missing ' + $exe) }
$f = Join-Path $PSScriptRoot 'probe-reopen.json'
if (Test-Path $f) { Remove-Item $f -Force }
$flags = @('INFINITY_SHELL_PROBE','INFINITY_SHELL_PROBE_FILE','INFINITY_SHELL_PROBE_REOPEN','INFINITY_SHELL_PROBE_PLAYZONE','INFINITY_SHELL_PROBE_UIACTS','INFINITY_SHELL_PROBE_ACTIONS','INFINITY_SHELL_PROBE_SETTINGS','INFINITY_SHELL_PROBE_TOOLBAR','INFINITY_SHELL_PROBE_LIB','INFINITY_SHELL_PROBE_KEYS','INFINITY_SHELL_PROBE_PARTS','INFINITY_SHELL_PROBE_READER')
foreach ($n in $flags) { Remove-Item ('Env:\' + $n) -ErrorAction SilentlyContinue }
$profileDir = Join-Path $PSScriptRoot 'probe-reopen-profile'
if (Test-Path $profileDir) { Remove-Item $profileDir -Recurse -Force }
$env:INFINITY_SHELL_PROBE_PROFILE = $profileDir
$env:INFINITY_SHELL_PROBE='1'; $env:INFINITY_SHELL_PROBE_FILE=$f
$env:INFINITY_SHELL_PROBE_REOPEN='1'
$p = Start-Process -FilePath $exe -PassThru -WindowStyle Hidden
if (-not $p.WaitForExit(300000)) { $p.Kill(); throw 'timeout' }
if (-not (Test-Path $f)) { throw 'probe wrote no file' }
$j = [System.IO.File]::ReadAllText($f,[System.Text.Encoding]::UTF8) | ConvertFrom-Json
$u = $j.reopenProbe
if (-not $u) { throw 'reopenProbe missing from report' }
$fail = 0
function Chk($n,$ok,$v){ if($ok){Write-Output ('PASS ' + $n + ' ' + $v)}else{Write-Output ('FAIL ' + $n + ' ' + $v); $script:fail++} }
Chk 'no-error' (-not $u.error) ('error=' + $u.error)
$ini = $u.steps.initial
$opn = $u.steps.opened
$c1 = $u.steps.afterFirstClose
$c2 = $u.steps.afterSecondClose
$r1 = $u.steps.reopenedFirst
$r2 = $u.steps.reopenedSecond
$bm = $u.steps.beforeMenu
$rm = $u.steps.reopenedByMenu
$es = $u.steps.emptyStack
$cp = $u.steps.capClosed
$cd = $u.steps.capped
$c1closed = @($c1.closed)
$c2closed = @($c2.closed)
$rmUrls = @($rm.urls)
Chk 'stack-starts-empty' ($ini.closed.Count -eq 0 -and $ini.max -eq 12) ('closed=' + $ini.closed.Count + ' max=' + $ini.max)
Chk 'three-tabs-open' ($opn.count -eq ($ini.count + 3) -and $opn.nodes -eq $opn.count) ('count=' + $opn.count + ' nodes=' + $opn.nodes)
Chk 'close-button-works' ([string]$u.steps.closedGamma -eq 'ok' -and [string]$u.steps.closedBeta -eq 'ok') ('gamma=' + $u.steps.closedGamma + ' beta=' + $u.steps.closedBeta)
Chk 'closing-remembers-one' ($c1.count -eq ($opn.count - 1) -and $c1closed.Count -eq 1 -and ($c1closed[0] -match 'gamma')) ('count=' + $c1.count + ' closed=' + $c1closed[0])
Chk 'closing-remembers-order' ($c2.count -eq ($opn.count - 2) -and $c2closed.Count -eq 2 -and ($c2closed[1] -match 'beta')) ('closed=' + ($c2closed -join ','))
Chk 'shortcut-not-swallowed' ($u.steps.keyPrevented -eq $true) ('defaultPrevented=' + $u.steps.keyPrevented)
Chk 'shortcut-brings-tab-back' ($r1.count -eq ($c2.count + 1) -and $r1.nodes -eq $r1.count -and [string]$r1.activeUrl -match 'beta') ('count=' + $r1.count + ' nodes=' + $r1.nodes + ' active=' + $r1.activeUrl)
Chk 'most-recent-closed-first' ([string]$r1.activeUrl -match 'beta' -and [string]$r1.toast -match 'Beta') ('active=' + $r1.activeUrl + ' toast=' + $r1.toast)
Chk 'shortcut-restores-title' ([string]$r1.activeTitle -eq 'Beta Notes') ('title=' + $r1.activeTitle)
Chk 'shortcut-says-so' ([string]$r1.toast -match '已重新打开') ('toast=' + $r1.toast)
Chk 'second-press-restores-older' ($r2.count -eq ($r1.count + 1) -and [string]$r2.toast -match 'Gamma') ('count=' + $r2.count + ' toast=' + $r2.toast)
Chk 'menu-row-reopens' ([string]$u.steps.menuClicked -eq 'ok' -and $rm.count -eq ($bm.count + 1) -and ($rmUrls -join ',') -match 'alpha') ('menu=' + $u.steps.menuClicked + ' count=' + $rm.count + ' closedBefore=' + $bm.closed.Count)
Chk 'empty-stack-says-empty' ($es.count -eq $rm.count -and $es.closed.Count -eq 0 -and [string]$es.toast -match '没有可重新打开') ('count=' + $es.count + ' closed=' + $es.closed.Count + ' toast=' + $es.toast)
Chk 'cap-closed-thirteen' ($cp.clicked -eq 13 -and $cp.ids -eq 13) ('clicked=' + $cp.clicked + ' ids=' + $cp.ids)
Chk 'cap-keeps-twelve' ($cd.closed -eq 12 -and $cd.max -eq 12) ('closed=' + $cd.closed + ' max=' + $cd.max)
if ($fail -eq 0) { Write-Output 'REOPEN-PASS'; exit 0 } else { Write-Output ('REOPEN-FAIL ' + $fail); exit 1 }
