@echo off
title DWG converter - leave this window open
cd /d "%~dp0"
if not exist node_modules call npm.cmd install
call npm.cmd start
pause
