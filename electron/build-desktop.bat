@echo off
setlocal
title Build J.A.R.V.I.S. Desktop App (.exe)

cd /d "%~dp0.."

:: Activate Node 24 from fnm if installed
where fnm >nul 2>&1
if %errorlevel%==0 (
  for /f "tokens=*" %%i in ('fnm env --shell cmd') do call %%i
  call fnm use 24 >nul 2>&1
)

echo [1/4] Building J.A.R.V.I.S. interface...
call npm run build
if errorlevel 1 (
  echo Build failed. Make sure npm install --legacy-peer-deps was run in the main folder.
  pause
  exit /b 1
)

echo [2/4] Bundling UI into desktop shell...
if exist "electron\app-dist" rmdir /s /q "electron\app-dist"
xcopy /e /i /y "dist" "electron\app-dist" >nul

echo [3/4] Installing Electron packager (first run takes a minute)...
cd /d "%~dp0"
call npm install
if errorlevel 1 (
  echo Electron install failed.
  pause
  exit /b 1
)

echo [4/4] Creating J.A.R.V.I.S. Windows installer...
call npm run dist
if errorlevel 1 (
  echo Packaging failed.
  pause
  exit /b 1
)

echo.
echo Done! Opening the installer folder...
start "" "%~dp0dist-exe"
pause
