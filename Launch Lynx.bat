@echo off
title Lynx Music
setlocal

cd /d "%~dp0"

:: Start Lynx dev server if port 5173 is not already listening
netstat -ano | findstr ":5173 " | findstr "LISTENING" >nul 2>&1
if errorlevel 1 (
  start "Lynx Server" /min cmd /c "pnpm --dir web dev"
  timeout /t 3 /nobreak >nul
)

set "BRAVE=%LOCALAPPDATA%\BraveSoftware\Brave-Browser\Application\brave.exe"
set "CHROME=%ProgramFiles%\Google\Chrome\Application\chrome.exe"
set "EDGE=%ProgramFiles(x86)%\Microsoft\Edge\Application\msedge.exe"

if exist "%BRAVE%" (
  start "" "%BRAVE%" --app=http://localhost:5173/
) else if exist "%CHROME%" (
  start "" "%CHROME%" --app=http://localhost:5173/
) else if exist "%EDGE%" (
  start "" "%EDGE%" --app=http://localhost:5173/
) else (
  start "" http://localhost:5173/
)
