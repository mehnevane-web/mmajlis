@echo off
chcp 65001 >nul
cd /d "%~dp0"
where node >nul 2>nul
if errorlevel 1 (
  echo Install Node.js LTS from https://nodejs.org then run this file again.
  pause
  exit /b 1
)
echo Step 1 of 2: sign in to Cloudflare. A browser window will open, press Allow.
call npx --yes wrangler@4 login
if errorlevel 1 goto failed
echo Step 2 of 2: publishing...
call npx --yes wrangler@4 deploy
if errorlevel 1 goto failed
echo.
echo Done. Your site link ends with .workers.dev (see above).
pause
exit /b 0
:failed
echo.
echo Publishing failed. Take a screenshot of this window.
pause
exit /b 1
