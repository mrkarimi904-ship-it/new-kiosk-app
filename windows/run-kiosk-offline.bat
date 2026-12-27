@echo off
setlocal EnableExtensions

set "OPEN_ONLY=0"
if /i "%~1"=="--open-browser-only" set "OPEN_ONLY=1"

cd /d "%~dp0.."

if not exist ".env" (
  if exist ".env.example" copy /Y ".env.example" ".env" >nul
)

set "KIOSK_PORT=3000"
set "KIOSK_KEY_SET=0"
if exist ".env" (
  for /f "usebackq tokens=1,* delims==" %%A in (".env") do (
    if /i "%%~A"=="PORT" set "KIOSK_PORT=%%~B"
    if /i "%%~A"=="DADBAN_KIOSK_API_KEY" (
      set "RAW_KEY=%%~B"
      setlocal EnableDelayedExpansion
      set "RAW_KEY=!RAW_KEY:"=!"
      set "RAW_KEY=!RAW_KEY: =!"
      if not "!RAW_KEY!"=="" (
        endlocal & set "KIOSK_KEY_SET=1"
      ) else (
        endlocal
      )
    )
  )
)
if "%KIOSK_KEY_SET%"=="0" (
  echo [WARN] DADBAN_KIOSK_API_KEY is empty in .env! Copy the exact key from your server .env into .env.
)
set "KIOSK_PORT=%KIOSK_PORT:"=%"
for /f "tokens=1" %%P in ("%KIOSK_PORT%") do set "KIOSK_PORT=%%P"
if "%KIOSK_PORT%"=="" set "KIOSK_PORT=3000"

set "KIOSK_URL=http://127.0.0.1:%KIOSK_PORT%/?kiosk=1&fullscreen=1#kiosk-express"

if "%OPEN_ONLY%"=="1" (
  ping -n 4 127.0.0.1 >nul
  start "" "%KIOSK_URL%"
  exit /b 0
)

set "NODE_EXE="
where node >nul 2>nul
if not errorlevel 1 (
  set "NODE_EXE=node"
) else (
  if exist "%ProgramFiles%\nodejs\node.exe" set "NODE_EXE=%ProgramFiles%\nodejs\node.exe"
  if exist "%ProgramFiles(x86)%\nodejs\node.exe" set "NODE_EXE=%ProgramFiles(x86)%\nodejs\node.exe"
  if exist "%LOCALAPPDATA%\Programs\nodejs\node.exe" set "NODE_EXE=%LOCALAPPDATA%\Programs\nodejs\node.exe"
)

if "%NODE_EXE%"=="" (
  echo [ERROR] Node.js was not found. Please install Node.js 16+ and try again.
  pause
  exit /b 1
)

if not exist "dist-server\server.mjs" (
  echo [ERROR] Missing dist-server\server.mjs. Please rebuild with: npm run build:win
  pause
  exit /b 1
)

echo Checking port %KIOSK_PORT% for any previous Dadban Gate Kiosk instance...
REM Pure netstat + taskkill fallback (works on Windows 7, 8.1, 10, 11 without PowerShell Get-NetTCPConnection)
for /f "tokens=5" %%P in ('netstat -ano 2^>nul ^| findstr /R /C:":%KIOSK_PORT% .*LISTENING"') do (
  if not "%%P"=="0" (
    echo Stopping previous process PID %%P on port %KIOSK_PORT%...
    taskkill /F /PID %%P >nul 2>nul
  )
)

REM Wait ~1 second cleanly (ping works even when stdin is redirected on older Windows)
ping -n 2 127.0.0.1 >nul

echo Starting Dadban Gate Kiosk (offline standalone bundle) on http://127.0.0.1:%KIOSK_PORT% ...

set "PS_EXE="
where powershell >nul 2>nul
if not errorlevel 1 (
  set "PS_EXE=powershell.exe"
) else (
  if exist "%SystemRoot%\System32\WindowsPowerShell\v1.0\powershell.exe" (
    set "PS_EXE=%SystemRoot%\System32\WindowsPowerShell\v1.0\powershell.exe"
  )
)

if not "%PS_EXE%"=="" (
  "%PS_EXE%" -NoProfile -ExecutionPolicy Bypass -Command "Get-ChildItem -Path '%~dp0*.ps1' -ErrorAction SilentlyContinue | ForEach-Object { try { Unblock-File -Path $_.FullName -ErrorAction SilentlyContinue } catch {} }" >nul 2>nul
  start "" "%PS_EXE%" -NoProfile -ExecutionPolicy Bypass -WindowStyle Hidden -File "%~dp0start-kiosk-fullscreen.ps1"
) else (
  REM Clean PowerShell-less fallback (avoids broken cmd /c quote/& escaping on legacy Windows)
  start "" /min cmd /c call "%~f0" --open-browser-only
)

"%NODE_EXE%" "dist-server\server.mjs"
pause
