@echo off
rem Double-click to start the demo (runs start-demo.ps1).
powershell -NoProfile -ExecutionPolicy Bypass -File "%~dp0start-demo.ps1" %*
pause
