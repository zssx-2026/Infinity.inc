Write-Output ("### " + 'node work/audit-i18n.mjs')
& node work/audit-i18n.mjs 2>&1 | Select-Object -Last 4
Write-Output ("exit=" + $LASTEXITCODE)
Write-Output ("### " + 'node work/audit-hardcoded.mjs')
& node work/audit-hardcoded.mjs 2>&1 | Select-Object -Last 4
Write-Output ("exit=" + $LASTEXITCODE)
Write-Output ("### " + 'node work/audit-shortcuts.mjs')
& node work/audit-shortcuts.mjs 2>&1 | Select-Object -Last 4
Write-Output ("exit=" + $LASTEXITCODE)
Write-Output ("### " + 'node work/audit-uistale.mjs')
& node work/audit-uistale.mjs 2>&1 | Select-Object -Last 4
Write-Output ("exit=" + $LASTEXITCODE)
Write-Output ("### " + 'node work/audit-buttons.mjs')
& node work/audit-buttons.mjs 2>&1 | Select-Object -Last 4
Write-Output ("exit=" + $LASTEXITCODE)
Write-Output ("### " + 'node work/audit-ps1-bom.mjs')
& node work/audit-ps1-bom.mjs 2>&1 | Select-Object -Last 4
Write-Output ("exit=" + $LASTEXITCODE)
Write-Output ("### " + 'node work/audit-bridge.mjs')
& node work/audit-bridge.mjs 2>&1 | Select-Object -Last 4
Write-Output ("exit=" + $LASTEXITCODE)
Write-Output ("### " + 'node work/audit-i18n-unused.mjs')
& node work/audit-i18n-unused.mjs 2>&1 | Select-Object -Last 4
Write-Output ("exit=" + $LASTEXITCODE)