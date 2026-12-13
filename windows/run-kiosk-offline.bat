@echo off
cd /d "%~dp0.."
if not exist ".env" (
  if exist ".env.example" copy /Y ".env.example" ".env" >nul
)
echo Starting Dadban Gate Kiosk (offline standalone bundle)...
start "" powershell -NoProfile -ExecutionPolicy Bypass -WindowStyle Hidden -File "%~dp0start-kiosk-fullscreen.ps1"
node "dist-server\server.mjs"
pause
