@echo off
cd /d "%~dp0"
powershell.exe -NoProfile -ExecutionPolicy Bypass -File "%~dp0Update-Start.ps1" -LocalApp
if errorlevel 1 pause
