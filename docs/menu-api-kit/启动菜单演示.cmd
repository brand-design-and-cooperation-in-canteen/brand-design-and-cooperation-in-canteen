@echo off
setlocal
chcp 65001 >nul
cd /d "%~dp0"
set "PYTHONUTF8=1"
set "DATABASE_URL="
if not exist ".venv\Scripts\python.exe" (
    python -m venv .venv
    if errorlevel 1 goto fail
)
".venv\Scripts\python.exe" -c "import main" >nul 2>nul
if errorlevel 1 (
    ".venv\Scripts\python.exe" -m pip install -r requirements.txt
    if errorlevel 1 goto fail
)
".venv\Scripts\python.exe" manage.py demo
if errorlevel 1 goto fail
".venv\Scripts\python.exe" demo_server.py
if errorlevel 1 goto fail
exit /b 0
:fail
echo Could not start the menu demo. Check the message above.
pause
exit /b 1
