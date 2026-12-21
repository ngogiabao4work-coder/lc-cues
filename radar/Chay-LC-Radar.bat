@echo off
setlocal
chcp 65001 >nul
title LC Radar - bam Tat app trong Radar de tat
set "LCR_FAILURE=Khong mo duoc thu muc LC Radar"
cd /d "%~dp0" || goto loi
where /q node || set "PATH=%~dp0..\..;%PATH%"
set "LCR_FAILURE=Khong tim thay Node.js"
where /q node || goto loi
set "LCR_FAILURE=Can Node.js 22.13 tro len co node:sqlite"
node -e "require('node:sqlite')" >nul 2>nul || goto loi
rem v5.14.1: Radar dang chay ngam thi chi mo lai giao dien, khong chuan bi thu vien (tranh npm ci khi file dang bi giu)
node scripts\mo-neu-dang-chay.js 2>nul && exit /b 0
set "LCR_FAILURE=Chuan bi thu vien that bai. Kiem tra mang va chay Cai-dat.bat"
node scripts\package-radar.js prepare || goto loi
rem v5.36.0: vong chay/khoi dong lai nam trong scripts\chay.js (cap nhat khong lam hong .bat dang chay)
node scripts\chay.js
set "LC_RADAR_EXIT=%errorlevel%"
:het
if not "%LC_RADAR_EXIT%"=="0" (
  set "LCR_FAILURE=May chu LC Radar dung voi ma %LC_RADAR_EXIT%"
  goto loi
)
if defined LCR_HIDDEN exit /b 0
pause
exit /b %LC_RADAR_EXIT%

:loi
if not defined LCR_HIDDEN goto hienloi
set "LCR_LOG_DIR=%~dp0data"
if defined LCR_DATA_DIR set "LCR_LOG_DIR=%LCR_DATA_DIR%"
if not defined LCR_DATA_DIR for /f "delims=" %%d in ('node -e "process.stdout.write(require('./src/data-dir').resolveDataDir())" 2^>nul') do set "LCR_LOG_DIR=%%d"
if not exist "%LCR_LOG_DIR%" mkdir "%LCR_LOG_DIR%"
>>"%LCR_LOG_DIR%\loi-khoi-dong.txt" echo [%date% %time%] %LCR_FAILURE%
if not defined LCR_TEST powershell.exe -NoProfile -NonInteractive -WindowStyle Hidden -Command "$null=(New-Object -ComObject WScript.Shell).Popup(($env:LCR_FAILURE + [Environment]::NewLine + 'Mo Chay-LC-Radar.bat de xem chi tiet.'),60,'LC Radar',16)"
exit /b 1
:hienloi
echo %LCR_FAILURE%
echo Chua mo duoc LC Radar. Hay chay Cai-dat.bat va xem thong bao.
pause
exit /b 1
