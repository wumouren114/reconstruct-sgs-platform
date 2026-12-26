@echo off
chcp 65001 >nul
title 三国杀 DIY 平台本地服务 (127.0.0.1:8081)
cd /d "%~dp0"
echo ============================================
echo   正在启动三国杀 DIY 平台（纯本地，无需联网）
echo   启动后将自动打开 http://127.0.0.1:8081
echo   想关闭游戏服务时，直接关闭本窗口即可
echo ============================================
echo.
start "" cmd /c "timeout /t 3 /nobreak >nul && start http://127.0.0.1:8081"
pnpm --dir noname dev
pause
