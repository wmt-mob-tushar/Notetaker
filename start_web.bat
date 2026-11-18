@echo off
rem Bot engine + core server, then opens the dashboard in your default browser.
call "%~dp0scripts\common.bat" prepare || exit /b 1
cd /d "%~dp0"
curl -s -o nul http://127.0.0.1:4545 && (echo OK already running & start http://127.0.0.1:4545 & exit /b 0)
start "WMT Notetaker core" bun core/src/server.ts
for /l %%i in (1,1,60) do (
  curl -s -o nul http://127.0.0.1:4545 && goto up
  timeout /t 1 /nobreak >nul
)
echo X core did not start & exit /b 1
:up
start http://127.0.0.1:4545
echo OK WMT Notetaker: http://127.0.0.1:4545
