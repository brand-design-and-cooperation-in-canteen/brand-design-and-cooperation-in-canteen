@echo off
setlocal
cd /d "%~dp0"
chcp 65001 >nul
title 盐火 AI 宣传视频剪辑工作台

set "YANHU_PYTHON="
set "YANHU_PYTHON_ARGS="

if exist ".tools\python\python.exe" (
    set "YANHU_PYTHON=.tools\python\python.exe"
) else (
    where py >nul 2>nul
    if not errorlevel 1 (
        set "YANHU_PYTHON=py"
        set "YANHU_PYTHON_ARGS=-3"
    ) else (
        where python >nul 2>nul
        if not errorlevel 1 set "YANHU_PYTHON=python"
    )
)

if not defined YANHU_PYTHON (
    echo.
    echo  未找到 Python 3.10 或更高版本。
    echo  请安装 Python，并在安装时勾选 Add Python to PATH。
    echo.
    pause
    exit /b 1
)

"%YANHU_PYTHON%" %YANHU_PYTHON_ARGS% launch.py
if errorlevel 1 (
    echo.
    echo  盐火启动失败，请查看上方错误信息。
    echo.
    pause
)

endlocal
