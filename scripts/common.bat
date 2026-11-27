@echo off
rem Shared helpers for the start_*.bat launchers. Called with: call scripts\common.bat prepare
cd /d "%~dp0.."
if "%PORT%"=="" (set URL=http://127.0.0.1:4545) else (set URL=http://127.0.0.1:%PORT%)
if /i "%1"=="prepare" goto prepare
goto :eof

:prepare
where bun >nul 2>nul || (echo X Bun is required: https://bun.sh & exit /b 1)
rem The local bot (bot\lab) is only needed when BOT_URL is not set; with BOT_URL the server uses that shared bot server.
if "%BOT_URL%"=="" (
  where docker >nul 2>nul || (echo X Docker Desktop is required: https://docs.docker.com/desktop/ & exit /b 1)
  where bash >nul 2>nul || (echo X Git Bash or WSL is required to start the bot engine: https://git-scm.com & exit /b 1)
)
if not exist "%USERPROFILE%\WMT-Notetaker" mkdir "%USERPROFILE%\WMT-Notetaker"
if not exist node_modules (echo * installing root dependencies & call bun install --silent)
if not exist apps\web\dist\index.html (
  echo * building web app
  pushd apps\web & call bun install --silent & call bun run build >nul & popd
)
if not "%BOT_URL%"=="" (echo * using the bot at %BOT_URL% & goto :eof)
curl -s -o nul http://127.0.0.1:5120/ && (echo * bot engine already running) || (echo * starting bot engine & bash bot/lab/start.sh)
goto :eof
