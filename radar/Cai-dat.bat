@echo off
chcp 65001 >nul
cd /d "%~dp0"
where node >nul 2>nul || set "PATH=%~dp0..\..;%PATH%"
echo Dang cai LC Radar (lan dau mat 1-2 phut)...
call npm install --omit=dev
echo.
echo Xong! Bam dup Chay-LC-Radar.bat de mo app.
pause
