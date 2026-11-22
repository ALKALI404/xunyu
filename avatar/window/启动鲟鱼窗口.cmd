@echo off
chcp 65001 >nul
rem 鲟鱼窗口启动器：确保依赖服务在跑，再开窗口
rem 2026-11-14 建；2026-11-20 修「只出现在任务栏」——起完之后强制还原并提到前台
setlocal

call :check 9340 XunyuStartWorkdesk
call :check 9334 "XunyuStartServices"

start "" /normal "%~dp0XunyuWebWindow.exe"

rem 等窗口把句柄建出来（最多 15 秒），然后 SW_RESTORE + 置前
powershell -NoProfile -ExecutionPolicy Bypass -File "%~dp0还原窗口.ps1"
exit /b 0

:check
rem %1=端口 %2=计划任务名
powershell -NoProfile -Command "if(-not (Get-NetTCPConnection -LocalPort %1 -State Listen -ErrorAction SilentlyContinue)){ exit 1 } else { exit 0 }"
if errorlevel 1 (
  echo [信息] 端口 %1 没在听，尝试启动任务 %2 …
  schtasks /Run /TN %2 >nul 2>&1
  timeout /t 3 /nobreak >nul
)
exit /b 0
