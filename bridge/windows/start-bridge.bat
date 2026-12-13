@echo off
REM Starts the fingerprint bridge. Leave the window open while people are punching in.
cd /d "%~dp0"
if not exist "Corpus360Bridge.exe" (
  echo Not built yet. Run build.bat first.
  pause
  exit /b 1
)
Corpus360Bridge.exe
pause
