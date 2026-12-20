@echo off
setlocal EnableExtensions DisableDelayedExpansion
cd /d "%~dp0" || exit /b 1
where.exe node.exe >nul 2>&1
if errorlevel 1 (
  echo LC Pocket can Node.js 22.13 tro len. Hay cai Node.js LTS tu https://nodejs.org/
  pause
  exit /b 1
)
echo Dang cap nhat kho tu lccues.com...
node.exe scripts\portable.js --refresh
set "result=%errorlevel%"
pause
exit /b %result%
