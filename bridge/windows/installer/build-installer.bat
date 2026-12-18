@echo off
REM Makes the single file a shop downloads: build\Corpus360-Fingerprint-Setup.exe
REM
REM Needs Inno Setup 6 (https://jrsoftware.org/isdl.php). Run build.bat first so the exe exists.
REM
REM If Mantra ever give written permission to redistribute their driver, drop their setup .exe into
REM installer\payload\ and run this again: it is picked up automatically, installed silently when the driver is
REM missing, and the shop then sees one installer instead of being sent to Mantra's website. Nothing else changes.
setlocal enabledelayedexpansion
cd /d "%~dp0"

if not exist "..\build\Corpus360Bridge.exe" (
  echo ..\build\Corpus360Bridge.exe is missing. Run build.bat first.
  exit /b 1
)

set ISCC=
for %%P in (
  "%ProgramFiles(x86)%\Inno Setup 6\ISCC.exe"
  "%ProgramFiles%\Inno Setup 6\ISCC.exe"
) do if exist %%P set ISCC=%%P
if "%ISCC%"=="" (
  echo Inno Setup 6 was not found. Install it from https://jrsoftware.org/isdl.php
  exit /b 1
)

REM Pick up a Mantra setup if one has been placed in payload\.
set MANTRA=
if exist "payload" (
  for %%F in (payload\*.exe) do set MANTRA=%%~nxF
)

if "!MANTRA!"=="" (
  echo Building without a bundled Mantra driver ^(the shop is sent to Mantra's download page^).
  %ISCC% /Qp "Corpus360Bridge.iss"
) else (
  echo Building with bundled Mantra driver: !MANTRA!
  %ISCC% /Qp "/DMantraSetup=!MANTRA!" "Corpus360Bridge.iss"
)
if errorlevel 1 exit /b 1

echo.
echo Built ..\build\Corpus360-Fingerprint-Setup.exe
