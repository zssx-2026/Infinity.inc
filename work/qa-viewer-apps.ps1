# Install Cloud, then prove the installed window renders the real product inventory.
$ErrorActionPreference = 'Stop'
$root = Split-Path -Parent $PSScriptRoot
Set-Location $root
$rel = Join-Path $root 'cpp\release\v1.0pre8'
$prog = Join-Path $env:LOCALAPPDATA 'Programs\Infinity.Inc'
$d = Join-Path $prog 'Infinity Cloud'
if (Test-Path -LiteralPath $d) { Remove-Item -Recurse -Force $d }
Remove-Item -Recurse -Force (Join-Path $env:APPDATA 'infinity-shell') -ErrorAction SilentlyContinue
$out = Join-Path $PSScriptRoot 'qa-apps.json'
if (Test-Path -LiteralPath $out) { Remove-Item -LiteralPath $out -Force }

$setup = Join-Path $rel 'InfinityCloud_1.0.0-pre8_win64_setup.exe'
$pr = Start-Process -FilePath $setup -ArgumentList '/S' -PassThru -Wait -WindowStyle Hidden
Write-Output ('install exit=' + $pr.ExitCode)
$exe = Join-Path $d 'inc_shell\inc_window.exe'
if (-not (Test-Path -LiteralPath $exe)) { throw "missing installed window: $exe" }
$env:INFINITY_SHELL_PROBE = '1'
$env:INFINITY_SHELL_PROBE_FILE = $out
# The installed chrome must honour the accelerators its menu prints, so the
# probe presses them in the packaged build rather than only in the dev tree.
$env:INFINITY_SHELL_PROBE_KEYS = '1'
# The packaged About box and exit dialog must also stop describing a shell that
# is not there: read them from the installed window, not just the dev tree.
$env:INFINITY_SHELL_PROBE_ABOUT = '1'
$env:INFINITY_SHELL_PROBE_EXIT = '1'
$p = Start-Process -FilePath $exe -PassThru -WindowStyle Hidden
if (-not $p.WaitForExit(240000)) { $p.Kill(); throw 'probe timed out' }
if (-not (Test-Path -LiteralPath $out)) { throw 'no probe json' }
$j = [System.IO.File]::ReadAllText($out, [System.Text.Encoding]::UTF8) | ConvertFrom-Json
$keys = @($j.apps.PSObject.Properties.Name)
Write-Output ('apps=' + ($keys -join ','))
foreach ($k in $keys) { Write-Output ('  ' + $k + ' installed=' + $j.apps.$k.installed) }
Write-Output ('keys ctrlJOpens=' + $j.keyProbe.ctrlJOpens + ' ctrlJCloses=' + $j.keyProbe.ctrlJCloses + ' ctrlHKind=' + $j.keyProbe.ctrlHKind)
Write-Output ('about version=' + $j.aboutProbe.version + ' host=' + $j.aboutProbe.host + ' apps=' + $j.aboutProbe.apps + ' shell=' + $j.aboutProbe.shell + ' visible=' + $j.aboutProbe.visible)
Write-Output ('about hostTitle=' + $j.aboutProbe.hostTitle)
Write-Output ('exit visible=' + $j.exitProbe.visible + ' sidebarOff=' + $j.exitProbe.sidebarOff + ' body=' + $j.exitProbe.body)
$ok = ($j.aboutProbe.version -eq 'v1.0.0') -and ($j.aboutProbe.host -notmatch 'postMessage') -and ($j.aboutProbe.hostTitle -match 'postMessage') -and ($j.aboutProbe.apps -eq 'INC') -and ($j.aboutProbe.visible -eq $true) -and ($j.aboutProbe.shell -match 'Electron') -and ($j.exitProbe.visible -eq $true) -and ($j.exitProbe.sidebarOff -ge 1) -and ($j.exitProbe.body -match '\u4e0d\u4f1a\u81ea\u52a8\u6062\u590d') -and ($j.exitProbe.bodyEn -match 'Restore session') -and ($keys.Count -ge 3) -and ($j.apps.inc.installed -eq $true) -and ($j.apps.ifm.installed -eq $false) -and ($j.keyProbe.ctrlJOpens -eq $true) -and ($j.keyProbe.ctrlJCloses -eq $true) -and ($j.keyProbe.ctrlHHistory -eq $true) -and ($j.homeSetting -notlike 'http://127.0.0.1:*')
if (-not $ok) { Write-Output 'VIEWER-APPS FAIL'; exit 1 }

# A restore promise only holds across launches: save a session from the installed
# build, then start it again and read the tabs back.
$outSave = Join-Path $PSScriptRoot 'qa-session-save.json'
if (Test-Path -LiteralPath $outSave) { Remove-Item -LiteralPath $outSave -Force }
# These two launches must be plain ones: the key probe presses Ctrl+H, which
# navigates the active tab to about:history and would leave no web tab to restore.
foreach ($k in @('INFINITY_SHELL_PROBE_KEYS','INFINITY_SHELL_PROBE_ABOUT','INFINITY_SHELL_PROBE_EXIT','INFINITY_SHELL_PROBE_PAGES','INFINITY_SHELL_PROBE_NTP','INFINITY_SHELL_PROBE_HISTORY')) { Remove-Item ("Env:\" + $k) -ErrorAction SilentlyContinue }
# A restore test needs a profile nobody has written to: the probe launch above
# quits through the exit path and stores a session in localStorage as well as in
# shell-session.json, so deleting the file alone still restores the old tabs.
$profileDir = Join-Path $PSScriptRoot 'qa-session-profile'
if (Test-Path -LiteralPath $profileDir) { Remove-Item -LiteralPath $profileDir -Recurse -Force }
$env:INFINITY_SHELL_PROBE_PROFILE = $profileDir
$env:INFINITY_SHELL_PROBE_SESSION_SAVE = '1'
$env:INFINITY_SHELL_PROBE_FILE = $outSave
$p2 = Start-Process -FilePath $exe -PassThru -WindowStyle Hidden
if (-not $p2.WaitForExit(240000)) { $p2.Kill(); throw 'session save probe timed out' }
$j2 = [System.IO.File]::ReadAllText($outSave, [System.Text.Encoding]::UTF8) | ConvertFrom-Json
Write-Output ('session-save saved=' + $j2.sessionProbe.saved + ' tabs=' + (@($j2.sessionProbe.tabs) -join '|'))
Remove-Item Env:\INFINITY_SHELL_PROBE_SESSION_SAVE
$outRead = Join-Path $PSScriptRoot 'qa-session-read.json'
if (Test-Path -LiteralPath $outRead) { Remove-Item -LiteralPath $outRead -Force }
$env:INFINITY_SHELL_PROBE_SESSION_READ = '1'
$env:INFINITY_SHELL_PROBE_FILE = $outRead
$p3 = Start-Process -FilePath $exe -PassThru -WindowStyle Hidden
if (-not $p3.WaitForExit(240000)) { $p3.Kill(); throw 'session read probe timed out' }
$j3 = [System.IO.File]::ReadAllText($outRead, [System.Text.Encoding]::UTF8) | ConvertFrom-Json
$tabs3 = @($j3.sessionProbe.tabs)
Write-Output ('session-read restored=' + $j3.sessionProbe.restored + ' tabs=' + ($tabs3 -join '|'))
$joined3 = $tabs3 -join '|'
$restoreOk = ([int]$j3.sessionProbe.restored -ge 2) -and ($joined3 -match 'history about:history') -and ($joined3 -notmatch '19999') -and ($joined3 -match 'web http://127\.0\.0\.1:\d+/')
if ($restoreOk) {
  # the restored web tab must point at THIS launch's server, not the previous port
  $wantHome = [string]$j3.sessionProbe.home
  if ($joined3 -notmatch ('web ' + [regex]::Escape($wantHome))) { $restoreOk = $false }
  Write-Output ('session-read wantHome=' + $wantHome)
}
if (-not $restoreOk) { Write-Output 'VIEWER-APPS FAIL (session restore)'; exit 1 }
Remove-Item Env:\INFINITY_SHELL_PROBE_SESSION_READ -ErrorAction SilentlyContinue
# The app cards are the product's front door: clicking one must start the
# shipped product and land on its own UI, not on a static sample page.
$outApp = Join-Path $PSScriptRoot 'qa-app-launch.json'
if (Test-Path -LiteralPath $outApp) { Remove-Item -LiteralPath $outApp -Force }
$env:INFINITY_SHELL_PROBE_APPS = '1'
# Only Infinity Cloud is installed here, so the honest thing the shipped shell
# can prove is the negative case: a card for a product that is not installed
# must say so instead of leaving a blank tab. (The launch path itself is proven
# end to end in the dev tree by work/probe-app-launch.ps1, where every product
# exists; this pass flips to the positive case once the next package ships the
# parametrised probe.)
$env:INFINITY_SHELL_PROBE_APP_ID = 'int'
$env:INFINITY_SHELL_PROBE_FILE = $outApp
$p4 = Start-Process -FilePath $exe -PassThru -WindowStyle Hidden
if (-not $p4.WaitForExit(240000)) { $p4.Kill(); throw 'app launch probe timed out' }
$j4 = [System.IO.File]::ReadAllText($outApp, [System.Text.Encoding]::UTF8) | ConvertFrom-Json
$ap = $j4.apps
$appOk = ([string]::IsNullOrEmpty([string]$ap.url)) -and (-not [string]::IsNullOrEmpty([string]$ap.error)) -and ([int]$ap.webviews -eq 0)
Write-Output ('app-card url=' + $ap.url + ' error=' + $ap.error + ' webviews=' + $ap.webviews)
if (-not $appOk) { Write-Output 'VIEWER-APPS FAIL (app card)'; exit 1 }
Remove-Item Env:\INFINITY_SHELL_PROBE_APPS -ErrorAction SilentlyContinue
Remove-Item Env:\INFINITY_SHELL_PROBE_APP_ID -ErrorAction SilentlyContinue

# Every accelerator the menu prints must have a branch in the shipped build too.
$outSc = Join-Path $PSScriptRoot 'qa-shortcuts.json'
if (Test-Path -LiteralPath $outSc) { Remove-Item -LiteralPath $outSc -Force }
$scProfile = Join-Path $PSScriptRoot 'qa-shortcuts-profile'
if (Test-Path -LiteralPath $scProfile) { Remove-Item -LiteralPath $scProfile -Recurse -Force }
$env:INFINITY_SHELL_PROBE_PROFILE = $scProfile
$env:INFINITY_SHELL_PROBE_SHORTCUTS = '1'
$env:INFINITY_SHELL_PROBE_FILE = $outSc
$p5 = Start-Process -FilePath $exe -PassThru -WindowStyle Hidden
if (-not $p5.WaitForExit(300000)) { $p5.Kill(); throw 'shortcut probe timed out' }
$j5 = [System.IO.File]::ReadAllText($outSc, [System.Text.Encoding]::UTF8) | ConvertFrom-Json
$sc = $j5.shortcutsProbe
$steps5 = @($sc.steps)
$byName = @{}
foreach ($st in $steps5) { $byName[[string]$st.step] = $st }
$scOk = ([string]::IsNullOrEmpty([string]$sc.error)) -and ($steps5.Count -ge 15) -and ($byName['ctrl-t'].tabs -eq 2) -and ($byName['ctrl-w'].tabs -eq 1) -and ([string]$byName['ctrl-l'].value -eq 'address') -and ($byName['ctrl-j-open'].value -eq $true) -and ([string]$byName['ctrl-h'].url -eq 'about:history') -and ([string]$byName['f6'].value -eq 'address')
Write-Output ('shortcuts steps=' + $steps5.Count + ' ctrl-t=' + $byName['ctrl-t'].tabs + ' ctrl-l=' + $byName['ctrl-l'].value + ' ctrl-h=' + $byName['ctrl-h'].url)
if (-not $scOk) { Write-Output 'VIEWER-APPS FAIL (shortcuts)'; exit 1 }
Remove-Item Env:\INFINITY_SHELL_PROBE_SHORTCUTS -ErrorAction SilentlyContinue
# The sidebar search box has a listener; the shipped build must really filter.
$outSr = Join-Path $PSScriptRoot 'qa-search.json'
if (Test-Path -LiteralPath $outSr) { Remove-Item -LiteralPath $outSr -Force }
$srProfile = Join-Path $PSScriptRoot 'qa-search-profile'
if (Test-Path -LiteralPath $srProfile) { Remove-Item -LiteralPath $srProfile -Recurse -Force }
$env:INFINITY_SHELL_PROBE_PROFILE = $srProfile
$env:INFINITY_SHELL_PROBE_SEARCH = '1'
$env:INFINITY_SHELL_PROBE_FILE = $outSr
$p6 = Start-Process -FilePath $exe -PassThru -WindowStyle Hidden
if (-not $p6.WaitForExit(300000)) { $p6.Kill(); throw 'search probe timed out' }
$j6 = [System.IO.File]::ReadAllText($outSr, [System.Text.Encoding]::UTF8) | ConvertFrom-Json
$sr = $j6.searchProbe
$steps6 = @($sr.steps)
$byS = @{}
foreach ($st in $steps6) { $byS[[string]$st.step] = $st }
$srOk = ([string]::IsNullOrEmpty([string]$sr.error)) -and ($byS['all-tabs'].rows -eq 3) -and ($byS['title-match'].rows -eq 1) -and ($byS['url-match'].rows -eq 1) -and ($byS['miss'].rows -eq 0) -and ([string]$byS['miss'].empty -ne '') -and ($byS['cleared'].rows -eq 3)
Write-Output ('search all=' + $byS['all-tabs'].rows + ' title=' + $byS['title-match'].rows + ' url=' + $byS['url-match'].rows + ' miss=' + $byS['miss'].rows + ' cleared=' + $byS['cleared'].rows)
if (-not $srOk) { Write-Output 'VIEWER-APPS FAIL (search)'; exit 1 }
Remove-Item Env:\INFINITY_SHELL_PROBE_SEARCH -ErrorAction SilentlyContinue
Remove-Item Env:\INFINITY_SHELL_PROBE_PROFILE -ErrorAction SilentlyContinue
# The reader ships two vendored libraries; the installed build must still render
# a real file, refuse the three bad inputs, and re-read from disk on reload.
$outRd = Join-Path $PSScriptRoot 'qa-reader.json'
if (Test-Path -LiteralPath $outRd) { Remove-Item -LiteralPath $outRd -Force }
$rdProfile = Join-Path $PSScriptRoot 'qa-reader-profile'
if (Test-Path -LiteralPath $rdProfile) { Remove-Item -LiteralPath $rdProfile -Recurse -Force }
$env:INFINITY_SHELL_PROBE_PROFILE = $rdProfile
$env:INFINITY_SHELL_PROBE_READER = '1'
$env:INFINITY_SHELL_PROBE_FILE = $outRd
$p7 = Start-Process -FilePath $exe -PassThru -WindowStyle Hidden
if (-not $p7.WaitForExit(300000)) { $p7.Kill(); throw 'reader probe timed out' }
$j7 = [System.IO.File]::ReadAllText($outRd, [System.Text.Encoding]::UTF8) | ConvertFrom-Json
$rd = $j7.reader
$rdSteps = @{}
foreach ($st in @($rd.steps)) { $rdSteps[[string]$st.step] = $st }
$rdMd = $rdSteps['markdown']
$rdSrc = $rdSteps['markdown-source']
$rdRl = $rdSteps['reload']
$rdOk = ([string]::IsNullOrEmpty([string]$rd.error)) -and ($rdMd.md -eq $true) -and (([string]$rdMd.h1).Length -gt 0) -and ($rdMd.scripts -eq 0) -and ($rdMd.onerror -eq 0) -and ($rdMd.imgMissing -ge 1) -and ($rdSrc.hljs -gt 0) -and ($rdRl.gutter -eq 9) -and (-not [string]::IsNullOrEmpty([string]$rdSteps['binary'].err)) -and (-not [string]::IsNullOrEmpty([string]$rdSteps['too-large'].err)) -and (-not [string]::IsNullOrEmpty([string]$rdSteps['missing'].err))
Write-Output ('reader md=' + $rdMd.md + ' h1=' + $rdMd.h1 + ' hljs=' + $rdSrc.hljs + ' reloadGutter=' + $rdRl.gutter)
if (-not $rdOk) { Write-Output 'VIEWER-APPS FAIL (reader)'; exit 1 }
Remove-Item Env:\INFINITY_SHELL_PROBE_READER -ErrorAction SilentlyContinue
# The play zone is a panel whose whole value is what it stores: the installed
# build must write the name, colour and theme into localStorage and read them back.
$outPz = Join-Path $PSScriptRoot 'qa-playzone.json'
if (Test-Path -LiteralPath $outPz) { Remove-Item -LiteralPath $outPz -Force }
$pzProfile = Join-Path $PSScriptRoot 'qa-playzone-profile'
if (Test-Path -LiteralPath $pzProfile) { Remove-Item -LiteralPath $pzProfile -Recurse -Force }
$env:INFINITY_SHELL_PROBE_PROFILE = $pzProfile
$env:INFINITY_SHELL_PROBE_PLAYZONE = '1'
$env:INFINITY_SHELL_PROBE_FILE = $outPz
$p8 = Start-Process -FilePath $exe -PassThru -WindowStyle Hidden
if (-not $p8.WaitForExit(300000)) { $p8.Kill(); throw 'playzone probe timed out' }
$j8 = [System.IO.File]::ReadAllText($outPz, [System.Text.Encoding]::UTF8) | ConvertFrom-Json
$pz = $j8.playzone
$pzOk = ([string]::IsNullOrEmpty([string]$pz.error)) -and ([string]$pz.steps.name.saved.zone.name -eq 'Probe Zone A') -and ([string]$pz.steps.primary.saved.zone.primary -eq '#ff8800') -and ([string]$pz.steps.theme.saved.zone.theme -eq 'light') -and ([int]$pz.steps.newZone.count -eq 2) -and ($pz.steps.closed.open -eq $false) -and ([int]$pz.steps.closed.count -eq 2)
Write-Output ('playzone name=' + $pz.steps.name.saved.zone.name + ' primary=' + $pz.steps.primary.saved.zone.primary + ' theme=' + $pz.steps.theme.saved.zone.theme + ' zones=' + $pz.steps.closed.count)
if (-not $pzOk) { Write-Output 'VIEWER-APPS FAIL (playzone)'; exit 1 }
Remove-Item Env:\INFINITY_SHELL_PROBE_PLAYZONE -ErrorAction SilentlyContinue
# Drag-sort, session save/clear and reset-to-defaults are three clicks whose
# effect is invisible unless it is read back; press them in the installed build.
$outUa = Join-Path $PSScriptRoot 'qa-uiactions.json'
if (Test-Path -LiteralPath $outUa) { Remove-Item -LiteralPath $outUa -Force }
$uaProfile = Join-Path $PSScriptRoot 'qa-uiactions-profile'
if (Test-Path -LiteralPath $uaProfile) { Remove-Item -LiteralPath $uaProfile -Recurse -Force }
$env:INFINITY_SHELL_PROBE_PROFILE = $uaProfile
$env:INFINITY_SHELL_PROBE_UIACTS = '1'
$env:INFINITY_SHELL_PROBE_FILE = $outUa
$p9 = Start-Process -FilePath $exe -PassThru -WindowStyle Hidden
if (-not $p9.WaitForExit(300000)) { $p9.Kill(); throw 'uiactions probe timed out' }
$j9 = [System.IO.File]::ReadAllText($outUa, [System.Text.Encoding]::UTF8) | ConvertFrom-Json
$ua = $j9.uiActions
$uaDrag = $ua.steps.drag
$uaAfter = $ua.steps.dragAfter
$uaFirst = @($uaDrag.mid)[0]
$uaOk = ([string]::IsNullOrEmpty([string]$ua.error)) -and ([string]$uaFirst -eq [string]$uaDrag.lastId) -and (($uaAfter.dom -join ',') -eq ($uaAfter.state -join ',')) -and ($ua.steps.sessionSave.saved -eq $true) -and ([int]$ua.steps.sessionSave.tabs -eq 3) -and ($ua.steps.sessionClear.cleared -eq $true) -and ([string]$ua.steps.reset.locale -eq 'zh-CN') -and ([string]$ua.steps.reset.themeMode -eq 'dark')
Write-Output ('uiactions drag0=' + @($uaDrag.mid)[0] + ' savedTabs=' + $ua.steps.sessionSave.tabs + ' cleared=' + $ua.steps.sessionClear.cleared + ' resetLocale=' + $ua.steps.reset.locale)
if (-not $uaOk) { Write-Output 'VIEWER-APPS FAIL (uiactions)'; exit 1 }
Remove-Item Env:\INFINITY_SHELL_PROBE_UIACTS -ErrorAction SilentlyContinue
Remove-Item Env:\INFINITY_SHELL_PROBE_PROFILE -ErrorAction SilentlyContinue
# The download panel's rows and percentages are painted by the page, so the
# installed build has to prove bytes stop and restart on the real engine.
$outDl = Join-Path $PSScriptRoot 'qa-downloads.json'
if (Test-Path -LiteralPath $outDl) { Remove-Item -LiteralPath $outDl -Force }
$dlProfile = Join-Path $PSScriptRoot 'qa-downloads-profile'
if (Test-Path -LiteralPath $dlProfile) { Remove-Item -LiteralPath $dlProfile -Recurse -Force }
$env:INFINITY_SHELL_PROBE_PROFILE = $dlProfile
$env:INFINITY_SHELL_PROBE_DOWNLOADS = '1'
$env:INFINITY_SHELL_PROBE_FILE = $outDl
$p10 = Start-Process -FilePath $exe -PassThru -WindowStyle Hidden
if (-not $p10.WaitForExit(420000)) { $p10.Kill(); throw 'downloads probe timed out' }
$j10 = [System.IO.File]::ReadAllText($outDl, [System.Text.Encoding]::UTF8) | ConvertFrom-Json
$dl = $j10.downloadsProbe
$dlSt = $dl.steps.started; $dlPa = $dl.steps.paused; $dlFz = $dl.steps.frozen; $dlRs = $dl.steps.resumed; $dlCn = $dl.steps.canceled; $dlSm = $dl.steps.small
$dlOk = ([string]::IsNullOrEmpty([string]$dl.error)) -and ($dl.steps.open.open -eq $true) -and ($dlSt.status -eq 'running') -and ($dlSt.received -gt 0) -and ($dlSt.diskBytes -ge $dlSt.received) -and ($dlPa.status -eq 'paused') -and ($dlFz.received -eq $dlPa.received) -and ($dlRs.received -gt $dlPa.received) -and ($dlCn.status -eq 'canceled') -and ($dlCn.diskExists -eq $false) -and ($dl.steps.removed.count -eq 0) -and ($dlSm.status -eq 'done') -and ($dlSm.diskBytes -eq $dl.smallBytes) -and ([string]$dlSm.sha -eq [string]$dl.smallShaExpected)
Write-Output ('downloads started=' + $dlSt.received + ' paused=' + $dlPa.received + ' resumed=' + $dlRs.received + ' canceled=' + $dlCn.status + ' small=' + $dlSm.diskBytes)
if (-not $dlOk) { Write-Output 'VIEWER-APPS FAIL (downloads)'; exit 1 }
Remove-Item Env:\INFINITY_SHELL_PROBE_DOWNLOADS -ErrorAction SilentlyContinue
# A saved collection has to be renameable, and the new name has to survive a
# reload - the row only used to offer open and delete.
$outCol = Join-Path $PSScriptRoot 'qa-collections.json'
if (Test-Path -LiteralPath $outCol) { Remove-Item -LiteralPath $outCol -Force }
$colProfile = Join-Path $PSScriptRoot 'qa-collections-profile'
if (Test-Path -LiteralPath $colProfile) { Remove-Item -LiteralPath $colProfile -Recurse -Force }
$env:INFINITY_SHELL_PROBE_PROFILE = $colProfile
$env:INFINITY_SHELL_PROBE_COLLECTIONS = '1'
$env:INFINITY_SHELL_PROBE_FILE = $outCol
$p11 = Start-Process -FilePath $exe -PassThru -WindowStyle Hidden
if (-not $p11.WaitForExit(300000)) { $p11.Kill(); throw 'collections probe timed out' }
$j11 = [System.IO.File]::ReadAllText($outCol, [System.Text.Encoding]::UTF8) | ConvertFrom-Json
$cp = $j11.collectionsProbe
$cSaved = $cp.steps | Where-Object { $_.step -eq 'saved' } | Select-Object -First 1
$cRen = $cp.steps | Where-Object { $_.step -eq 'renamed' } | Select-Object -First 1
$cRel = $cp.steps | Where-Object { $_.step -eq 'after-reload' } | Select-Object -First 1
$cEmp = $cp.steps | Where-Object { $_.step -eq 'empty-rejected' } | Select-Object -First 1
$cDel = $cp.steps | Where-Object { $_.step -eq 'deleted' } | Select-Object -First 1
$cOk = ([string]::IsNullOrEmpty([string]$cp.error)) -and ($cSaved.count -eq 1) -and (($cSaved.tabs -join ',') -eq '2') -and (($cRen.names -join '|') -eq 'Probe Collection') -and (($cRel.names -join '|') -eq 'Probe Collection') -and (($cEmp.names -join '|') -eq 'Probe Collection') -and (([string]$cEmp.toast).Length -gt 0) -and ($cDel.count -eq 0)
Write-Output ('collections saved=' + $cSaved.count + ' tabs=' + ($cSaved.tabs -join ',') + ' renamed=' + ($cRen.names -join '|') + ' reload=' + ($cRel.names -join '|') + ' deleted=' + $cDel.count)
if (-not $cOk) { Write-Output 'VIEWER-APPS FAIL (collections)'; exit 1 }
Remove-Item Env:\INFINITY_SHELL_PROBE_COLLECTIONS -ErrorAction SilentlyContinue
# The three internal pages used to be menu entries that only showed a toast.
# This pass proves rows exist, one history row can be dropped alone, a favorite
# survives its toggle, and the profile page writes what was typed.
$outInt = Join-Path $PSScriptRoot 'qa-internal.json'
if (Test-Path -LiteralPath $outInt) { Remove-Item -LiteralPath $outInt -Force }
$intProfile = Join-Path $PSScriptRoot 'qa-internal-profile'
if (Test-Path -LiteralPath $intProfile) { Remove-Item -LiteralPath $intProfile -Recurse -Force }
$env:INFINITY_SHELL_PROBE_PROFILE = $intProfile
$env:INFINITY_SHELL_PROBE_INTERNAL = '1'
$env:INFINITY_SHELL_PROBE_FILE = $outInt
$p12 = Start-Process -FilePath $exe -PassThru -WindowStyle Hidden
if (-not $p12.WaitForExit(300000)) { $p12.Kill(); throw 'internal probe timed out' }
$j12 = [System.IO.File]::ReadAllText($outInt, [System.Text.Encoding]::UTF8) | ConvertFrom-Json
$it = $j12.internal
$iOk = ([string]::IsNullOrEmpty([string]$it.error)) -and (@($it.history).Count -ge 2) -and ($it.historyPage.rows -ge 2) -and ($it.historyDelete.clicked -eq $true) -and ($it.historyDelete.after -eq ($it.historyDelete.before - 1)) -and ($it.historyDelete.rows -eq $it.historyDelete.after) -and ($it.favAfter -eq ($it.favBefore + 1)) -and ($it.favoritesPage.rows -ge 1) -and ($it.collectionsPage.rows -ge 1) -and ([string]$it.profilePage.saved -eq 'Probe User') -and ($it.extensionsPage.rows -ge 6)
Write-Output ('internal history=' + @($it.history).Count + ' rows=' + $it.historyPage.rows + ' deleted=' + $it.historyDelete.before + '->' + $it.historyDelete.after + ' fav=' + $it.favBefore + '->' + $it.favAfter + ' ext=' + $it.extensionsPage.rows)
if (-not $iOk) { Write-Output 'VIEWER-APPS FAIL (internal)'; exit 1 }
Remove-Item Env:\INFINITY_SHELL_PROBE_INTERNAL -ErrorAction SilentlyContinue
# Ctrl+Shift+T is printed in the menu, so the installed build has to keep the
# stack of closed tabs and bring the most recent one back - through the key and
# through the menu row, both read back from the shell's own state.
$outRp = Join-Path $PSScriptRoot 'qa-reopen.json'
if (Test-Path -LiteralPath $outRp) { Remove-Item -LiteralPath $outRp -Force }
$rpProfile = Join-Path $PSScriptRoot 'qa-reopen-profile'
if (Test-Path -LiteralPath $rpProfile) { Remove-Item -LiteralPath $rpProfile -Recurse -Force }
$env:INFINITY_SHELL_PROBE_PROFILE = $rpProfile
$env:INFINITY_SHELL_PROBE_REOPEN = '1'
$env:INFINITY_SHELL_PROBE_FILE = $outRp
$p13 = Start-Process -FilePath $exe -PassThru -WindowStyle Hidden
if (-not $p13.WaitForExit(300000)) { $p13.Kill(); throw 'reopen probe timed out' }
$j13 = [System.IO.File]::ReadAllText($outRp, [System.Text.Encoding]::UTF8) | ConvertFrom-Json
$rp = $j13.reopenProbe
$rOk = ([string]::IsNullOrEmpty([string]$rp.error)) -and (@($rp.steps.initial.closed).Count -eq 0) -and ($rp.steps.initial.max -eq 12) -and ($rp.steps.opened.count -eq ($rp.steps.initial.count + 3)) -and ($rp.steps.opened.nodes -eq $rp.steps.opened.count) -and ((@($rp.steps.afterFirstClose.closed)[0]) -match 'gamma') -and (@($rp.steps.afterSecondClose.closed).Count -eq 2) -and ($rp.steps.keyPrevented -eq $true) -and ((@($rp.steps.reopenedFirst.activeUrl) -join ',') -match 'beta') -and ([string]$rp.steps.reopenedFirst.activeTitle -eq 'Beta Notes') -and (([string]$rp.steps.reopenedFirst.toast).Length -gt 0) -and ($rp.steps.reopenedSecond.count -eq ($rp.steps.reopenedFirst.count + 1)) -and ($rp.steps.reopenedByMenu.count -eq ($rp.steps.beforeMenu.count + 1)) -and ($rp.steps.emptyStack.count -eq $rp.steps.reopenedByMenu.count) -and (@($rp.steps.emptyStack.closed).Count -eq 0) -and ($rp.steps.capClosed.clicked -eq 13) -and ($rp.steps.capped.closed -eq 12)
Write-Output ('reopen tabs=' + $rp.steps.opened.count + ' reopened=' + $rp.steps.reopenedFirst.activeTitle + ' cap=' + $rp.steps.capped.closed)
if (-not $rOk) { Write-Output 'VIEWER-APPS FAIL (reopen)'; exit 1 }
Remove-Item Env:\INFINITY_SHELL_PROBE_REOPEN -ErrorAction SilentlyContinue
$u = Join-Path $d 'Uninstall.exe'
if (Test-Path -LiteralPath $u) {
  $pr = Start-Process -FilePath $u -ArgumentList '/S' -PassThru -Wait -WindowStyle Hidden
  Write-Output ('uninstall exit=' + $pr.ExitCode)
}
Start-Sleep -Seconds 2
if (Test-Path -LiteralPath $d) { Write-Output 'VIEWER-APPS FAIL (dir left)'; exit 1 }
Write-Output 'VIEWER-APPS PASS'
exit 0
