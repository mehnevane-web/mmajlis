@echo off
chcp 65001 >nul
cd /d "%~dp0"
where node >nul 2>nul
if errorlevel 1 (
  echo Node.js is not installed. Download it from https://nodejs.org
  pause
  exit /b 1
)
set "CF=cloudflared"
if exist "%~dp0cloudflared.exe" set "CF=%~dp0cloudflared.exe"
if exist "%~dp0cloudflared-windows-amd64.exe" set "CF=%~dp0cloudflared-windows-amd64.exe"
"%CF%" --version >nul 2>nul
if errorlevel 1 (
  echo cloudflared was not found.
  echo Download cloudflared-windows-amd64.exe and put it in this folder:
  echo https://github.com/cloudflare/cloudflared/releases/latest
  pause
  exit /b 1
)
start "Majlis server" cmd /k node server.js
echo.
echo Wait for a link ending with .trycloudflare.com and send it to your friend.
echo.
"%CF%" tunnel --url http://localhost:3000
pause
