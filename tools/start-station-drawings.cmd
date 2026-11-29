@echo off
rem Starts Station Drawings and the DWG converter. Leave both windows open.
cd /d "%~dp0.."
if not exist "node_modules" call npm.cmd install
if not exist "tools\dwg-converter\node_modules" call npm.cmd --prefix tools\dwg-converter install
start "DWG converter - leave open" cmd /k npm.cmd --prefix tools\dwg-converter start
rem The built app, not the development server: it has no test page that skips sign-in.
call npm.cmd run build
if errorlevel 1 (echo The app could not be built. & pause & exit /b 1)
start "Station Drawings - leave open" cmd /k npm.cmd run preview -- --port 5173 --strictPort --open
