@echo off
rem Xunyu window launcher (ASCII only: cmd parses as GBK, CJK breaks it)
setlocal
call :check 9340 XunyuStartWorkdesk
call :check 9334 "XunyuStartServices"
start "" /normal "%~dp0XunyuWebWindow.exe"
powershell -NoProfile -ExecutionPolicy Bypass -File "%~dp0restore-window.ps1"
exit /b 0

:check
powershell -NoProfile -Command "if(-not (Get-NetTCPConnection -LocalPort %1 -State Listen -ErrorAction SilentlyContinue)){ exit 1 } else { exit 0 }"
if errorlevel 1 (
  schtasks /Run /TN %2 >nul 2>&1
  ping -n 4 127.0.0.1 >nul
)
exit /b 0