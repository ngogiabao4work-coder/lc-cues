@echo off
chcp 65001 >nul
title Cai ffmpeg cho video web LC Cues
rem 14/12 (Mit): Radar dung ffmpeg de nen video trong thu muc cay thanh mp4 720p dang len lccues.com
where /q ffmpeg && (echo Da co ffmpeg roi, khong can cai. & pause & exit /b 0)
winget install --id Gyan.FFmpeg -e --accept-source-agreements --accept-package-agreements
if errorlevel 1 (echo Cai chua xong. Chup man hinh loi gui chi Mit nha. & pause & exit /b 1)
echo Xong. Tat han LC Radar roi mo lai de app nhan ffmpeg.
pause
