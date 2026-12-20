@echo off
REM Builds the Corpus360 fingerprint bridge with the C# compiler that is already part of Windows.
REM Nothing to install: .NET Framework 4.x ships with Windows 10 and 11, and the compiler comes with it.
REM
REM Mantra's dlls are NOT needed to build. The SDK is loaded by reflection at run time (MantraSdk.cs), so this
REM compiles on any Windows machine and the resulting service starts even where the driver is not installed yet.
REM
REM The MFS100 libraries are 32-bit, so this builds a 32-bit program on purpose.
setlocal
cd /d "%~dp0"

set CSC=%WINDIR%\Microsoft.NET\Framework\v4.0.30319\csc.exe
if not exist "%CSC%" (
  echo Could not find the Windows C# compiler at:
  echo   %CSC%
  echo This needs .NET Framework 4, which is part of Windows 10 and 11.
  exit /b 1
)

if not exist "build" mkdir build

echo Building...
"%CSC%" /nologo /target:exe /platform:x86 /out:build\Corpus360Bridge.exe ^
  /reference:System.ServiceProcess.dll ^
  /reference:System.Web.Extensions.dll ^
  /reference:System.Drawing.dll ^
  /reference:System.Security.dll ^
  Program.cs MantraSdk.cs Pairing.cs
if errorlevel 1 (
  echo.
  echo Build failed. Send the lines above to support.
  exit /b 1
)
echo.
echo Built build\Corpus360Bridge.exe
echo.
echo To try it without installing the service:  build\Corpus360Bridge.exe --console
echo To make the customer installer:            installer\build-installer.bat
