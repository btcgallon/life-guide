@echo off
chcp 65001 >nul
cd /d "%~dp0"
echo 正在启动「人生指南」本地服务...
start "人生指南服务" /min cmd /c "node server.mjs"
timeout /t 2 >nul
start "" "http://localhost:8317/"
echo 已打开 http://localhost:8317/ （关掉这个黑窗口不会停止服务；要停就把最小化的那个窗口关掉）
timeout /t 3 >nul
