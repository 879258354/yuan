@echo off
rem Build Yuan.exe with the .NET Framework compiler that ships with Windows.
rem Usage: build.bat   (output goes to the project root: ..\Yuan.exe)
setlocal
set "OUT=%~dp0..\Yuan.exe"
set "FW=%WINDIR%\Microsoft.NET\Framework64\v4.0.30319"
if not exist "%FW%\csc.exe" set "FW=%WINDIR%\Microsoft.NET\Framework\v4.0.30319"
if not exist "%FW%\csc.exe" (
  echo [ERROR] .NET Framework 4.x compiler not found.
  exit /b 1
)

set "ICON="
if exist "%~dp0Yuan.ico" set ICON=/win32icon:"%~dp0Yuan.ico"

"%FW%\csc.exe" /nologo /target:winexe /optimize+ %ICON% ^
  /out:"%OUT%" ^
  /r:System.dll /r:System.Core.dll /r:System.Windows.Forms.dll ^
  "%~dp0YuanLauncher.cs"

if errorlevel 1 (
  echo [ERROR] build failed
  exit /b 1
)
echo Built: %OUT%
