@echo off
cd /d "%~dp0packages\tui"
start "yuan-server" /b bun run server.ts > _server.log 2>&1
