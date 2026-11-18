@echo off
rem Bot engine + desktop app (tray + dashboard window; it starts the core itself).
call "%~dp0scripts\common.bat" prepare || exit /b 1
cd /d "%~dp0desktop"
if not exist node_modules call bun install --silent
bun run start
