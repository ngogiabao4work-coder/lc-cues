@echo off
setlocal
chcp 65001 >nul
cd /d "%~dp0" || goto loi
where /q node || set "PATH=%~dp0..\..;%PATH%"
where /q node || goto loi
node -e "require('node:sqlite')" >nul 2>nul || goto loi
echo Dang cai LC Radar (lan dau mat 1-2 phut)...
node scripts\package-radar.js install || goto loi
where /q hostinger.exe
if errorlevel 1 (
  echo De dang lccues.com, cai Hostinger CLI va chay hostinger auth login.
) else (
  hostinger.exe version
)
echo.
echo Xong! Bam dup Chay-LC-Radar.bat de mo app.
pause
exit /b 0

:loi
echo Cai dat chua xong. Can Node.js ho tro SQLite ^(khuyen dung Node 22.13 tro len^) va npm.
pause
exit /b 1
