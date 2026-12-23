@echo off
setlocal
chcp 65001 >nul
title Cai ffmpeg cho video web LC Cues
rem Radar dung ffmpeg de nen video trong thu muc cay thanh mp4 720p dang len lccues.com
rem Tai thang ban chinh thuc, khong can winget. App tu tim ffmpeg o tools\ffmpeg.exe
cd /d "%~dp0" || goto loi
where /q ffmpeg && goto co
if exist tools\ffmpeg.exe goto co
set "SYS=%SystemRoot%\System32"
set "ZIP=%TEMP%\lc-ffmpeg.zip"
set "TEN=ffmpeg-8.0.1-essentials_build"
set "MA=e2aaeaa0fdbc397d4794828086424d4aaa2102cef1fb6874f6ffd29c0b88b673"
if not exist tools mkdir tools || goto loi
echo Dang tai ffmpeg, khoang 100 MB...
"%SYS%\curl.exe" -fL --retry 3 -o "%ZIP%" "https://github.com/GyanD/codexffmpeg/releases/download/8.0.1/%TEN%.zip" || goto loi
echo Dang kiem tra tep vua tai...
"%SYS%\certutil.exe" -hashfile "%ZIP%" SHA256 | "%SYS%\findstr.exe" /i /c:"%MA%" >nul || goto loi
"%SYS%\tar.exe" -xf "%ZIP%" -C tools --strip-components 2 "%TEN%/bin/ffmpeg.exe" || goto loi
tools\ffmpeg.exe -hide_banner -version >nul || goto loi
del "%ZIP%"
echo Xong. Tat han LC Radar roi mo lai de app nhan ffmpeg.
pause
exit /b 0

:co
echo Da co ffmpeg roi, khong can cai.
pause
exit /b 0

:loi
if defined ZIP if exist "%ZIP%" del "%ZIP%"
if exist tools\ffmpeg.exe del tools\ffmpeg.exe
echo Cai chua xong. Kiem tra mang roi chay lai. Van loi thi chup man hinh gui Mit nha.
pause
exit /b 1
