@echo off
rem Headless: the server (server\: API + web app), plus the local bot when used. Close the window or Ctrl+C to stop.
call "%~dp0scripts\common.bat" prepare || exit /b 1
cd /d "%~dp0"
curl -s -o nul http://127.0.0.1:4545 && (echo OK WMT Notetaker is already running: http://127.0.0.1:4545 & exit /b 0)
echo OK WMT Notetaker server: http://127.0.0.1:4545
bun server/src/server.ts
