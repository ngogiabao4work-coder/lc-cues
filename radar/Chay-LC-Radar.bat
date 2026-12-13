@echo off
setlocal
chcp 65001 >nul
title LC Radar - dong cua so nay la tat app
cd /d "%~dp0" || goto loi
where /q node || set "PATH=%~dp0..\..;%PATH%"
where /q node || goto loi
node -e "require('node:sqlite')" >nul 2>nul || goto loi
node scripts\package-radar.js prepare || goto loi
rem v4.3.34: app tu mo trinh duyet khi da san sang; ma 75 = tu khoi dong lai de cap nhat
:chay
node server.js
set "LC_RADAR_EXIT=%errorlevel%"
if not "%LC_RADAR_EXIT%"=="75" goto het
set LCR_NO_OPEN=1
echo.
echo   Dang khoi dong lai LC Radar de cap nhat...
goto chay
:het
pause
exit /b %LC_RADAR_EXIT%

:loi
echo Chua mo duoc LC Radar. Hay chay Cai-dat.bat va xem thong bao.
pause
exit /b 1
