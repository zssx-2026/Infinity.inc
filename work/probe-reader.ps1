 [Console]::OutputEncoding=[Text.Encoding]::UTF8
$ErrorActionPreference='Stop'
Set-Location 'D:\dev\DeepSeekHarnessWorkspace\Infinity.inc'
$root = (Get-Location).Path
$dir = Join-Path $root 'shell\build\inc_gui-win32-x64'
$app = Join-Path $dir 'resources\app'
if (-not (Test-Path $dir)) { throw ('no shell dir: ' + $dir) }
# the probe runs the sources on disk, chrome included: the reader part and the
# vendored marked / highlight bundles only exist in work/webview2/ui
Copy-Item -Force (Join-Path $root 'shell\main.js') (Join-Path $app 'main.js')
Copy-Item -Force (Join-Path $root 'shell\preload.js') (Join-Path $app 'preload.js')
Copy-Item -Force (Join-Path $root 'shell\downloads.js') (Join-Path $app 'downloads.js')
$srcUi = Join-Path $root 'work\webview2\ui'
$dstUi = Join-Path $app 'ui'
if (Test-Path $dstUi) { Remove-Item -Recurse -Force $dstUi }
Copy-Item -Recurse -Force $srcUi $dstUi
$json = Join-Path $root 'work\reader-probe.json'
Remove-Item -Force $json -ErrorAction SilentlyContinue
$env:INFINITY_SHELL_PROBE = '1'
$env:INFINITY_SHELL_PROBE_FILE = $json
$env:INFINITY_SHELL_PROBE_READER = '1'
foreach ($k in @('INFINITY_SHELL_PROBE_DL','INFINITY_SHELL_PROBE_PNG','INFINITY_SHELL_PROBE_PARTS','INFINITY_SHELL_PROBE_SEARCH','INFINITY_SHELL_PROBE_SETTINGS','INFINITY_SHELL_PROBE_LIB','INFINITY_SHELL_PROBE_INTERNAL','INFINITY_SHELL_PROBE_SHORTCUTS','INFINITY_SHELL_PROBE_TOOLBAR','INFINITY_SHELL_PROBE_DEVTOOLS','INFINITY_SHELL_PROBE_APPS')) { Remove-Item ("Env:\" + $k) -ErrorAction SilentlyContinue }
$p = Start-Process -WindowStyle Hidden -FilePath (Join-Path $dir 'inc_gui.exe') -PassThru
$p.WaitForExit(180000) | Out-Null
Remove-Item Env:INFINITY_SHELL_PROBE, Env:INFINITY_SHELL_PROBE_FILE, Env:INFINITY_SHELL_PROBE_READER -ErrorAction SilentlyContinue
$pass = 0; $fail = 0
function Check($name, $cond, $extra) {
  if ($cond) { $script:pass++; Write-Output ('PASS ' + $name + ' :: ' + $extra) }
  else { $script:fail++; Write-Output ('FAIL ' + $name + ' :: ' + $extra) }
}
if (-not (Test-Path $json)) { Write-Output 'no probe file'; exit 1 }
$j = Get-Content $json -Raw -Encoding UTF8 | ConvertFrom-Json
$d = $j.reader
if (-not $d) { Write-Output ('no reader section: ' + (Get-Content $json -Raw -Encoding UTF8)); exit 1 }
if ($d.error) { Write-Output ('probe error: ' + $d.error); exit 1 }
$steps = @{}
foreach ($s in $d.steps) { $steps[$s.step] = $s }
function S($k) { return $steps[$k] }
Check 'reader-part-not-loaded-at-boot' (($d.boot.part -eq $false) -and ($d.boot.scripts -eq 0)) ('part=' + $d.boot.part + ' scripts=' + $d.boot.scripts)
$md = S 'markdown'
Check 'markdown-tab-opened' (($md.tabs -eq 1) -and ($md.kind -eq 'doc') -and ($md.name -eq 'note.md')) ('tabs=' + $md.tabs + ' kind=' + $md.kind + ' name=' + $md.name)
Check 'markdown-rendered' (($md.md -eq $true) -and ($md.h1 -eq '阅读器探针')) ('md=' + $md.md + ' h1=' + $md.h1)
Check 'markdown-meta' ($md.meta -like '*markdown*') ('meta=' + $md.meta)
Check 'sanitizer-strips-script' ($md.scripts -eq 0) ('scriptTags=' + $md.scripts)
Check 'sanitizer-strips-onerror' ($md.onerror -eq 0) ('onerrorAttrs=' + $md.onerror)
Check 'sanitizer-rewrites-relative-img' ($md.imgMissing -ge 1) ('missingImg=' + $md.imgMissing)
Check 'no-document-script-ran' ($md.pwned -eq 'undefined') ('pwned=' + $md.pwned)
$src = S 'markdown-source'
Check 'source-toggle' (($src.mode -eq 'source') -and ($src.pre -eq $true)) ('mode=' + $src.mode + ' pre=' + $src.pre)
Check 'source-highlighted' ($src.hljs -gt 0) ('hljsSpans=' + $src.hljs)
$wr = S 'wrap'
Check 'wrap-toggle' ($wr.wrap -eq $true) ('wrap=' + $wr.wrap)
$code = S 'code'
Check 'code-tab-opened' (($code.name -eq 'app.js') -and ($code.lang -eq 'javascript')) ('name=' + $code.name + ' lang=' + $code.lang)
Check 'code-highlighted' ($code.hljs -gt 0) ('hljsSpans=' + $code.hljs)
Check 'gutter-matches-file' ($code.gutter -eq 8) ('gutter=' + $code.gutter + ' expected=8')
$cp = S 'copy'
Check 'copy-reports-result' (-not [string]::IsNullOrEmpty($cp.toast)) ('toast=' + $cp.toast)
$rl = S 'reload'
Check 'reload-rereads-disk' ($rl.gutter -eq 9) ('gutter=' + $rl.gutter + ' expected=9')
$bin = S 'binary'
Check 'binary-refused' (-not [string]::IsNullOrEmpty($bin.err)) ('err=' + $bin.err)
$big = S 'too-large'
Check 'too-large-refused' (-not [string]::IsNullOrEmpty($big.err)) ('err=' + $big.err)
$gone = S 'missing'
Check 'missing-refused' (-not [string]::IsNullOrEmpty($gone.err)) ('err=' + $gone.err)
$closed = S 'closed'
Check 'tabs-closed' ($closed.tabs -eq 0) ('tabs=' + $closed.tabs)
Check 'reader-loaded-once' (($closed.part -eq $true) -and ($closed.readerScripts -eq 1)) ('part=' + $closed.part + ' scripts=' + $closed.readerScripts)
Write-Output ('READER-PASS ' + $pass + '/' + ($pass + $fail))
if ($fail -gt 0) { exit 1 }
