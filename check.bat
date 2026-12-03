@echo off
cd /d "%~dp0"
powershell -NoProfile -ExecutionPolicy Bypass -File scripts\check.ps1 %*
if errorlevel 1 exit /b 1
if /i not "%~1"=="nopause" if /i not "%~2"=="nopause" pause
