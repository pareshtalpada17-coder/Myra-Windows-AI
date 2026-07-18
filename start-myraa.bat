@echo off
chcp 65001 >nul
title MYRAA Launcher
color 0B

:: Change directory to the folder where this batch file is located
cd /d "%~dp0"
set "PROJECT_DIR=%CD%"

echo.
echo  ====================================================
echo         MYRAA  ALL-IN-ONE  LAUNCHER
echo         AI Desktop Companion  v2.0.0
echo  ====================================================
echo.

:: -------------------------------------------------
:: [1/5] Detect Python -- no more hardcoded paths!
:: -------------------------------------------------
echo  [1/5] Detecting Python...

if defined MYRAA_PYTHON (
    set "PYTHON_EXE=%MYRAA_PYTHON%"
    echo        Using MYRAA_PYTHON env: %MYRAA_PYTHON%
    goto :python_found
)

where python >nul 2>&1
if not errorlevel 1 (
    set "PYTHON_EXE=python"
    echo        Found: python
    goto :python_found
)

where python3 >nul 2>&1
if not errorlevel 1 (
    set "PYTHON_EXE=python3"
    echo        Found: python3
    goto :python_found
)

echo.
echo  [ERROR] Python not found in PATH!
echo  Please install Python 3.10+ or set MYRAA_PYTHON.
echo  Example: set MYRAA_PYTHON=C:\Python311\python.exe
echo.
pause
exit /b 1

:python_found
echo.

:: -------------------------------------------------
:: [2/5] Kill stale processes on ports 3000 and 8765
:: -------------------------------------------------
echo  [2/5] Cleaning up stale processes...

for /f "tokens=5" %%a in ('netstat -ano ^| findstr ":3000" ^| findstr "LISTENING" 2^>nul') do (
    echo        Killing PID %%a on port 3000
    taskkill /PID %%a /F >nul 2>&1
)
for /f "tokens=5" %%a in ('netstat -ano ^| findstr ":8765" ^| findstr "LISTENING" 2^>nul') do (
    echo        Killing PID %%a on port 8765
    taskkill /PID %%a /F >nul 2>&1
)
ping -n 2 127.0.0.1 >nul
echo        Done.
echo.

:: -------------------------------------------------
:: [3/5] Start Python Desktop Agent (port 8765)
:: -------------------------------------------------
echo  [3/5] Starting Desktop Control Agent (Python, port 8765)...

start "MYRAA-Agent" /MIN "%PYTHON_EXE%" -m uvicorn desktop_agent.main:app --host 127.0.0.1 --port 8765

set "AGENT_READY=0"
for /l %%i in (1,1,15) do (
    ping -n 2 127.0.0.1 >nul
    powershell -NoProfile -Command "try { Invoke-WebRequest -Uri 'http://127.0.0.1:8765/health' -UseBasicParsing -TimeoutSec 10 | Out-Null; exit 0 } catch { exit 1 }" >nul 2>&1
    if not errorlevel 1 (
        set "AGENT_READY=1"
        echo        Agent ONLINE [%%i/15] -- desktop tools ready!
        goto :agent_done
    )
    echo        ...waiting for agent %%i/15
)
:agent_done
if "%AGENT_READY%"=="0" (
    echo        [WARN] Agent not responding -- desktop control may be limited.
)
echo.

:: -------------------------------------------------
:: [4/5] Start Node.js / tsx server (port 3000)
:: -------------------------------------------------
echo  [4/5] Starting MYRAA Node server (port 3000)...

start "MYRAA-Server" /MIN cmd /c "npm run dev"

set "SERVER_READY=0"
for /l %%i in (1,1,30) do (
    ping -n 2 127.0.0.1 >nul
    powershell -NoProfile -Command "try { Invoke-WebRequest -Uri 'http://localhost:3000' -UseBasicParsing -TimeoutSec 10 | Out-Null; exit 0 } catch { exit 1 }" >nul 2>&1
    if not errorlevel 1 (
        set "SERVER_READY=1"
        echo        Server ONLINE [%%i/30] -- UI ready!
        goto :server_done
    )
    echo        ...waiting for server %%i/30
)
:server_done
if "%SERVER_READY%"=="0" (
    echo.
    echo  [ERROR] MYRAA server did not start in 30s.
    echo  Check the MYRAA-Server console window for errors.
    echo.
    pause
    exit /b 1
)
echo.

:: -------------------------------------------------
:: [5/5] Launch Electron app window
:: -------------------------------------------------
echo  [5/5] Launching MYRAA App Window...
echo.
echo  +------------------------------------------+
echo    Desktop Agent : http://127.0.0.1:8765
echo    MYRAA Server  : http://localhost:3000
echo    Mode          : Electron Desktop App
echo  +------------------------------------------+
echo.
echo  Close the MYRAA window or use tray icon to quit.
echo  (This console window can be minimized.)
echo.

npx electron .

:: -------------------------------------------------
:: Cleanup when Electron window is closed
:: -------------------------------------------------
echo.
echo  MYRAA closed. Cleaning up background services...

for /f "tokens=5" %%a in ('netstat -ano ^| findstr ":8765" ^| findstr "LISTENING" 2^>nul') do (
    taskkill /PID %%a /F >nul 2>&1
)
for /f "tokens=5" %%a in ('netstat -ano ^| findstr ":3000" ^| findstr "LISTENING" 2^>nul') do (
    taskkill /PID %%a /F >nul 2>&1
)

echo  All services stopped. Goodbye!
ping -n 4 127.0.0.1 >nul
