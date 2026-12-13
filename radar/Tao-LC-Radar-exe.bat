@echo off
chcp 65001 >nul
title Tao LC-Radar.exe
cd /d "%~dp0"
where node >nul 2>nul || set "PATH=%~dp0..\..;%PATH%"
node build\build-exe.js
echo.
pause
