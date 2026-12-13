@echo off
REM Builds the Corpus360 fingerprint bridge with the C# compiler that is already part of Windows.
REM Nothing to install: .NET Framework 4.x ships with Windows 10 and 11, and the compiler comes with it.
REM The MFS100 libraries are 32-bit, so this builds a 32-bit program on purpose.
setlocal
cd /d "%~dp0"

set CSC=%WINDIR%\Microsoft.NET\Framework\v4.0.30319\csc.exe
if not exist "%CSC%" (
  echo Could not find the Windows C# compiler at:
  echo   %CSC%
  echo This needs .NET Framework 4, which is part of Windows 10 and 11.
  pause
  exit /b 1
)

if not exist "MANTRA.MFS100.dll" (
  echo MANTRA.MFS100.dll is not in this folder.
  echo Copy these four files here from your Mantra driver folder,
  echo usually C:\Program Files\Mantra\MFS100\Driver\MFS100Test\ :
  echo.
  echo   MANTRA.MFS100.dll
  echo   MFS100Dll.dll
  echo   iengine_ansi_iso.dll
  echo   NBDeviceEngine.dll   ^(only if your folder has it^)
  echo.
  pause
  exit /b 1
)

echo Building...
"%CSC%" /nologo /target:exe /platform:x86 /out:Corpus360Bridge.exe ^
  /reference:MANTRA.MFS100.dll ^
  /reference:System.Web.Extensions.dll ^
  /reference:System.Drawing.dll ^
  Program.cs
if errorlevel 1 (
  echo.
  echo Build failed. Send the lines above to support.
  pause
  exit /b 1
)
echo.
echo Built Corpus360Bridge.exe
echo Run it with start-bridge.bat, or just double-click Corpus360Bridge.exe.
pause
