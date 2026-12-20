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
