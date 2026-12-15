@echo off
chcp 65001>nul
rem Stop Yuan Web Server.
rem 1) 先请求优雅退出（关闭监听后再 exit）——强杀会让子进程继承监听句柄，
rem    进程死了端口还占着，下次启动 EADDRINUSE，只能重启电脑。
rem 2) 3 秒还没退，再杀进程树。
powershell -NoProfile -ExecutionPolicy Bypass -Command "try { Invoke-RestMethod -Method Post 'http://127.0.0.1:3001/api/shutdown' -TimeoutSec 3 | Out-Null } catch {}"
timeout /t 3 /nobreak >nul
powershell -NoProfile -ExecutionPolicy Bypass -Command "$p = Get-NetTCPConnection -LocalPort 3001,3002,3003 -State Listen -ErrorAction SilentlyContinue | Select-Object -ExpandProperty OwningProcess -Unique; if ($p) { foreach ($id in $p) { taskkill /T /F /PID $id 2>$null | Out-Null } }"
echo [Yuan] Server stopped.
