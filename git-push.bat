@echo off
cd /d "%~dp0"
if "%~1"=="" (echo Usage: git-push.bat "commit message" & exit /b 1)
git add -A
git commit -m "%~1"
git push
if errorlevel 1 exit /b 1
if /i not "%~2"=="nopause" pause
