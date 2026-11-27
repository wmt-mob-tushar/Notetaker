@echo off
rem Windows desktop app (apps\windows) + the local bot when used. The app starts the local server itself.
call "%~dp0scripts\common.bat" prepare || exit /b 1
cd /d "%~dp0apps\windows"
if not exist node_modules call bun install --silent
bun run start
