@echo off
title EventFlow setup
cd /d "%~dp0"
echo ============================================
echo  EventFlow one-time setup
echo ============================================
where node >nul 2>nul || (echo [X] Node.js not found. Install Node 20+ from https://nodejs.org and run this again. & pause & exit /b 1)
where python >nul 2>nul || (echo [X] Python not found. Install Python 3.10+ from https://python.org and tick "Add to PATH". & pause & exit /b 1)
echo [OK] Node:
node -v
echo [OK] Python:
python --version

echo.
echo [1/5] Backend packages...
cd backend
call npm install --no-audit --no-fund || goto :fail
if not exist .env copy .env.example .env >nul

echo.
echo [2/5] Database (create, schema, migrations)...
call npm run setup || goto :fail

echo.
echo [3/5] Demo data...
call npm run seed || goto :fail
cd ..

echo.
echo [4/5] ML service packages...
cd ml-service
if not exist .env copy .env.example .env >nul
python -m pip install -r requirements.txt || goto :fail
cd ..

echo.
echo [5/5] Frontend packages...
cd frontend
call npm install --no-audit --no-fund || goto :fail
cd ..

echo.
echo ============================================
echo  Setup complete. Now run start-eventflow.bat
echo ============================================
pause
exit /b 0

:fail
echo.
echo [X] Setup stopped at the step above. Read the error, fix it, and run this again.
pause
exit /b 1
