@echo off
cd /d "%~dp0"
chcp 65001 >nul
node start.mjs %*
set "demo_exit=%errorlevel%"
pause
exit /b %demo_exit%
