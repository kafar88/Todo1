@echo off
cd /d D:\osd\Todo1
where node >nul 2>nul || exit /b 1

rem Start local server only if nothing is listening on port 3000
netstat -ano | findstr ":3000 " | findstr "LISTENING" >nul
if errorlevel 1 start "Just-Do-It Server" /MIN /B node server.js

rem Bidirectional sync with the hosted master (runs until logoff)
node sync.js --daemon
