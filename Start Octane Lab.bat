@echo off
cd /d "%~dp0"
where npm >nul 2>nul || (
  echo Node.js is not installed. Install Node.js from https://nodejs.org and run this again.
  pause & exit /b 1
)
if not exist node_modules (
  echo Installing dependencies, first launch only...
  call npm install || (pause & exit /b 1)
)
if not exist node_modules\electron\dist\electron.exe (
  echo Downloading Electron, first launch only...
  node node_modules\electron\install.js || (pause & exit /b 1)
)
set "ELECTRON_RUN_AS_NODE="
call npm start
if errorlevel 1 pause
