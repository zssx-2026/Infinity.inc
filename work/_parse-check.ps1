$ErrorActionPreference='Stop'
$tokens=$null; $errors=$null
$null=[System.Management.Automation.Language.Parser]::ParseFile((Resolve-Path 'work\qa-viewer-apps.ps1'),[ref]$tokens,[ref]$errors)
if($errors.Count -eq 0){'PARSE-OK'}else{ $errors | ForEach-Object { $_.Message } }
