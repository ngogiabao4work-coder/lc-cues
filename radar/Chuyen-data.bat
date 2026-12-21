@echo off
chcp 65001 >nul
cd /d "%~dp0"
rem v5.36.0: chuyen thu muc data sang o E. Tat Radar truoc khi chay.
set "DICH=%~1"
if "%DICH%"=="" set "DICH=E:\Long\LC-Radar-data"
node scripts\chuyen-data.js "%DICH%"
pause
