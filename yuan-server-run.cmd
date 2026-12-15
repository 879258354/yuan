@echo off
chcp 65001>nul
rem Yuan Web Server - background runner (used by scheduled task)
cd /d "%~dp0packages\tui"
bun run server.ts >> "%~dp0packages\tui\server.log" 2>&1
