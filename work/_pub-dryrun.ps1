$ErrorActionPreference = 'Continue'
Set-Location 'D:\dev\DeepSeekHarnessWorkspace\Infinity.inc'
$psi = 'protocol=https' + "`r`n" + 'host=github.com' + "`r`n`r`n"
$out = $psi | git credential fill 2>&1
'cred_lines=' + @($out).Count
$tok = (@($out) | Where-Object { $_ -like 'password=*' })[0]
'tok_len=' + $(if ($tok) { $tok.Substring(9).Length } else { -1 })
$env:GH_TOKEN = $tok.Substring(9)
'== studio'
node tools/publish-electron.mjs studio --tag v1.0.0-pre8 --dry-run 2>&1 | Select-Object -Last 6
'dry1_exit=' + $LASTEXITCODE
