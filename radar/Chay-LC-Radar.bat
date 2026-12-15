@echo off
setlocal
chcp 65001 >nul
title LC Radar
set "LCR_FAILURE=Khong mo duoc thu muc LC Radar"
cd /d "%~dp0" || goto loi
set "LCR_FAILURE=Khong tim thay Node.js"
where /q node || set "PATH=%~dp0..\..;%PATH%"
where /q node || goto loi
set "LCR_FAILURE=Node.js khong co node:sqlite. Can Node 22.13 tro len"
node -e "require('node:sqlite')" >nul 2>nul || goto loi
set "LCR_FAILURE=Chuan bi dependencies that bai. Chay Cai-dat.bat"
node scripts\package-radar.js prepare || goto loi

:chay
node server.js
set "LC_RADAR_EXIT=%errorlevel%"
if "%LC_RADAR_EXIT%"=="0" goto het
if not "%LC_RADAR_EXIT%"=="75" goto loi_server
set "LCR_NO_OPEN=1"
echo Dang khoi dong lai LC Radar de cap nhat...
goto chay

:het
if defined LCR_HIDDEN exit /b 0
pause
exit /b 0

:loi_server
set "LCR_FAILURE=May chu LC Radar dung voi ma %LC_RADAR_EXIT%. Kiem tra cong va xem loi trong cua so lenh"
:loi
echo %LCR_FAILURE%
if not defined LCR_HIDDEN goto loi_hien
if not defined LCR_DATA_DIR set "LCR_DATA_DIR=%~dp0data"
if not exist "%LCR_DATA_DIR%\." mkdir "%LCR_DATA_DIR%" 2>nul
>>"%LCR_DATA_DIR%\loi-khoi-dong.txt" echo [%date% %time%] %LCR_FAILURE%
if not defined LCR_HEADLESS powershell -NoProfile -Command "Add-Type -AssemblyName PresentationFramework; $msg = $env:LCR_FAILURE + [Environment]::NewLine + 'Chay Chay-LC-Radar.bat de xem chi tiet.'; [void][System.Windows.MessageBox]::Show($msg, 'LC Radar')"
exit /b 1

:loi_hien
pause
exit /b 1
