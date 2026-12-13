@echo off
rem local portal on 8003 (token from HKCU env, never on the command line)
for /f "tokens=2,*" %%a in ('reg query "HKCUEnvironment" /v gittoken_zssx-2026_1 2^>nul') do set "GITHUB_TOKEN=%%b"
set "PORT=8003"
cd /d "%~dp0"
node server.mjs
