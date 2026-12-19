@echo off
title EventFlow launcher
cd /d "%~dp0"
echo Starting EventFlow: API (5000), ML service (5001), web app (5173)...
start "EventFlow API" cmd /k "cd /d "%~dp0backend" && npm run dev"
start "EventFlow ML" cmd /k "cd /d "%~dp0ml-service" && python app.py"
start "EventFlow Web" cmd /k "cd /d "%~dp0frontend" && npm run dev"
echo Waiting for the services to start...
timeout /t 10 /nobreak >nul
start "" http://localhost:5173
echo.
echo EventFlow is running. Log in with demo@eventflow.dev / Demo@1234
echo To stop it, close the three EventFlow windows.
timeout /t 8 >nul
