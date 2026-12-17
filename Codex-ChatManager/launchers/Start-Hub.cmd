@echo off
setlocal
cd /d "%~dp0"
node "plugins\codex-hub\runtime\server.cjs" --web --open
if errorlevel 1 pause
