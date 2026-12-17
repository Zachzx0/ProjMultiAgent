@echo off
setlocal
cd /d "%~dp0"
node --version
if errorlevel 1 goto failed
call codex plugin marketplace add .
if errorlevel 1 goto failed
call codex plugin add codex-hub@codex-hub-local
if errorlevel 1 goto failed
echo Codex Hub installed. Open a new local chat.
pause
exit /b 0
:failed
echo Installation did not finish. Check Node.js and Codex CLI, then see README.md.
pause
exit /b 1
