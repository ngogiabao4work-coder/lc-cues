@echo off
setlocal
chcp 65001 >nul
title Cap nhat LC Radar
cd /d "%~dp0" || goto loi
where /q node || set "PATH=%~dp0..\..;%PATH%"
where /q node || goto loi
where /q git || goto loi
node scripts\package-radar.js update || goto loi
echo Da cap nhat. Neu LC Radar dang mo, app se tu khoi dong lai khi ranh.
pause
exit /b 0

:loi
echo Cap nhat chua xong. Kiem tra Node.js, Git va loi hien thi phia tren, sau do chay lai.
pause
exit /b 1
