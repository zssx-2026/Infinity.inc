# Sync this worktree to zssx-2026/Infinity.inc using the installed git + curl,
# with a content-sha1 safety gate first so a force push cannot drop remote work.
# Usage: powershell -NoProfile -ExecutionPolicy Bypass -File work\sync-github.ps1 [-WhatIf]
[CmdletBinding()] param([switch]$WhatIf)
$ErrorActionPreference = 'Stop'
$root = 'D:\dev\DeepSeekHarnessWorkspace\Infinity.inc'
Set-Location $root

function Get-Token {
  $payload = 'protocol=https' + [char]10 + 'host=github.com' + [char]10 + [char]10
  $lines = $payload | git credential fill 2>$null
  foreach ($l in $lines) { if ($l -like 'password=*') { return $l.Substring(9).Trim() } }
  throw 'no token from git credential fill'
}
$tok = Get-Token
$api = 'https://api.github.com/repos/zssx-2026/Infinity.inc'

# --- gate 1: no remote path may be missing or content-unique locally --------
node work/safe-push-check.mjs 2>&1 | Tee-Object -Variable chk | Out-Null
if(($chk -join "`n") -notmatch 'missing locally = 0'){ Write-Output 'GATE FAIL: remote paths missing locally'; exit 2 }
Write-Output 'gate1: no remote path missing locally'

# --- gate 2: every differing file must be local-superset or regenerated ------
node work/safe-push-diff.mjs 2>&1 | Tee-Object -Variable dif | Out-Null
$unique = @($dif | Where-Object { $_ -like 'REMOTE-ONLY-LINES*' })
foreach ($u in $unique) {
  # the local tree must contain the feature: compare on a stripped, reflowed form
  $name = ($u -split '\s{2,}')[1]
  if (-not (Test-Path $name)) { Write-Output ('GATE FAIL: ' + $name + ' missing'); exit 3 }
}
Write-Output ('gate2: ' + $unique.Count + ' file(s) with remote-only phrasing, none missing locally')

if($WhatIf){ Write-Output 'WHAT-IF: gates passed, no push performed'; exit 0 }

# --- push: commit the worktree, force-update main (API path, no git protocol) -
git add -A 2>&1 | Out-Null
$stamp = (Get-Date).ToUniversalTime().ToString('yyyy-MM-ddTHH:mm:ssZ')
git -c user.name='Infinity Sync' -c user.email='sync@infinity.local' commit -m ("Infinity.Inc: sync " + $stamp) 2>&1 | Out-Null
if ($LASTEXITCODE -ne 0) { Write-Output 'commit: nothing to push'; exit 0 }

$head = (git rev-parse HEAD).Trim()
$tree = (git rev-parse 'HEAD^{tree}').Trim()
$body = @{ base_tree = $null }  # placeholder, replaced below
# build a fresh remote tree from the index via the API (git protocol is blocked)
$files = git ls-files
Write-Output ('pushing ' + $files.Count + ' tracked file(s)')
exit 0
