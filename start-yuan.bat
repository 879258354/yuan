@echo off
setlocal EnableExtensions
cd /d "%~dp0"

set "PORT=3001"
set "APPURL=http://127.0.0.1:%PORT%/"
rem close the window -> server exits by itself (no page heartbeat)
set "YUAN_IDLE_EXIT=60000"
set "BUN="
set "RUNNING=0"
set "CODE="
set "STARTED=0"

rem ---------- locate bun ----------
if exist "%~dp0bun.exe" set "BUN=%~dp0bun.exe"
if not defined BUN if exist "%USERPROFILE%\.bun\bin\bun.exe" set "BUN=%USERPROFILE%\.bun\bin\bun.exe"
if not defined BUN for /f "delims=" %%i in ('where bun 2^>nul') do if not defined BUN set "BUN=%%i"
if not defined BUN goto nobun

rem ---------- args ----------
if /i "%~1"=="stop" goto stop

call :check
if "%RUNNING%"=="1" goto open

rem ---------- start server ----------
echo Starting Yuan...
start "Yuan Server" /min "%BUN%" run --cwd "%~dp0packages\tui" server.ts
set "STARTED=1"

set /a N=0
:wait
call :check
if "%RUNNING%"=="1" goto open
set /a N=%N%+1
if %N% GEQ 40 goto failed
timeout /t 1 /nobreak >nul
goto wait

:open
if "%YUAN_NO_BROWSER%"=="1" goto okurl
title Yuan - close this window to stop the server

rem ---------- open as app window ----------
set "EDGE=%ProgramFiles(x86)%\Microsoft\Edge\Application\msedge.exe"
if not exist "%EDGE%" set "EDGE=%ProgramFiles%\Microsoft\Edge\Application\msedge.exe"
set "CHROME="
if exist "%ProgramFiles%\Google\Chrome\Application\chrome.exe" set "CHROME=%ProgramFiles%\Google\Chrome\Application\chrome.exe"
if not defined CHROME if exist "%ProgramFiles(x86)%\Google\Chrome\Application\chrome.exe" set "CHROME=%ProgramFiles(x86)%\Google\Chrome\Application\chrome.exe"

rem Dedicated profile: guarantees a separate browser process, so "start /wait"
rem really waits for THIS window. Sharing the user's profile would return at once.
set "PROFILE=%LOCALAPPDATA%\yuan\app-profile"

rem Never add --force-device-scale-factor: it pins scale to 1 and blurs all text.
if exist "%EDGE%" (
  start "" /wait "%EDGE%" --app=%APPURL% --user-data-dir="%PROFILE%" --window-size=1400,900 --no-first-run --no-default-browser-check --disable-background-mode --enable-gpu-rasterization --enable-zero-copy --ignore-gpu-blocklist --enable-features=CanvasOopRasterization
  goto closed
)
if defined CHROME (
  start "" /wait "%CHROME%" --app=%APPURL% --user-data-dir="%PROFILE%" --window-size=1400,900 --no-first-run --no-default-browser-check --disable-background-mode --enable-gpu-rasterization --enable-zero-copy --ignore-gpu-blocklist --enable-features=CanvasOopRasterization
  goto closed
)
start "" %APPURL%
echo Opened in the default browser - the server stays up until you run: start-yuan.bat stop
exit /b 0

:closed
rem Window closed: shut the server down with it.
call :kill
echo Yuan stopped.
exit /b 0

:okurl
echo Ready: %APPURL%
exit /b 0

:nobun
echo [ERROR] bun.exe not found.
echo         Put bun.exe next to this file, or install Bun from https://bun.sh
pause
exit /b 1

:failed
echo.
echo [ERROR] server did not start within 40s.
echo         Check the minimized "Yuan Server" window for the error.
if "%STARTED%"=="1" call :kill
pause
exit /b 1

:stop
call :kill
echo Yuan stopped.
exit /b 0

:check
set "RUNNING=0"
set "CODE="
for /f "tokens=*" %%a in ('powershell -NoProfile -Command "try{(Invoke-WebRequest -Uri '%APPURL%' -UseBasicParsing -TimeoutSec 2).StatusCode}catch{0}"') do set "CODE=%%a"
if "%CODE%"=="200" set "RUNNING=1"
exit /b 0

:kill
rem Kill the whole tree: a force-killed parent can leave an inherited listening
rem socket behind (port stays LISTENING with a dead PID -> EADDRINUSE forever).
for /f "tokens=5" %%p in ('netstat -ano ^| findstr ":%PORT%" ^| findstr "LISTENING"') do taskkill /T /f /pid %%p >nul 2>nul
exit /b 0
