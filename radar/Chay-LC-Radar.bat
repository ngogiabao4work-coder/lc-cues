@echo off
chcp 65001 >nul
title LC Radar - dong cua so nay la tat app
cd /d "%~dp0"
where node >nul 2>nul || set "PATH=%~dp0..\..;%PATH%"
if not exist node_modules\playwright-core call npm install --omit=dev
rem v4.3.34: app tu mo trinh duyet khi da san sang; ma 75 = tu khoi dong lai de cap nhat
:chay
node server.js
if not "%errorlevel%"=="75" goto het
set LCR_NO_OPEN=1
echo.
echo   Dang khoi dong lai LC Radar de cap nhat...
goto chay
:het
pause
