@echo off
chcp 65001>nul
rem Yuan Web Server persistent starter - fully detached background process,
rem survives terminal/cmd close. Auto-start at logon via Startup shortcut.
powershell -NoProfile -ExecutionPolicy Bypass -File "%~dp0start-server.ps1"
