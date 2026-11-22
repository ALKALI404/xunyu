@echo off
rem 2026-11-18 修：记事本 23:35 才写，23:30 蒸馏永远吃不到当天内容
rem 改成：每次跑「昨天」的蒸馏（昨天的记事本已经完整落盘）
cd /d "E:\DeepFish\avatar\memory-pipeline"
for /f %%i in ('powershell -NoProfile -Command "(Get-Date).AddDays(-1).ToString('yyyy-MM-dd')"') do set YDAY=%%i
"C:\Program Files\nodejs\node.exe" "E:\DeepFish\avatar\memory-pipeline\memory-pipeline.mjs" --stage=daily --date=%YDAY%
