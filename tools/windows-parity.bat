@echo off
cd /d "%~dp0"

echo === parity.bat starting (build @@BUILD_COMMIT@@) === > "%~dp0result.txt"

if not exist "%~dp0libEGL.dll" (
  echo libEGL.dll is missing next to parity.bat -- run this from inside the >> "%~dp0result.txt"
  echo extracted zip, not from inside the zip file itself. >> "%~dp0result.txt"
)
if not exist "%~dp0host.js" (
  echo host.js is missing next to parity.bat -- run this from inside the >> "%~dp0result.txt"
  echo extracted zip, not from inside the zip file itself. >> "%~dp0result.txt"
)

echo. >> "%~dp0result.txt"
echo --- Windows version --- >> "%~dp0result.txt"
ver >> "%~dp0result.txt" 2>&1

echo. >> "%~dp0result.txt"
echo --- graphics card and driver --- >> "%~dp0result.txt"
powershell -NoProfile -Command "Get-CimInstance Win32_VideoController | Format-List Name,DriverVersion,DriverDate,AdapterRAM" >> "%~dp0result.txt" 2>&1
if errorlevel 1 echo (PowerShell GPU query failed; continuing without it) >> "%~dp0result.txt"

echo. >> "%~dp0result.txt"
echo --- headless render (--test), one frame to frame.ppm --- >> "%~dp0result.txt"
"%~dp03cpp.exe" --test "%~dp0frame.ppm" >> "%~dp0result.txt" 2>&1
echo exit code: %errorlevel% >> "%~dp0result.txt"

echo. >> "%~dp0result.txt"
echo --- windowed run (no flags), closed automatically after a few seconds --- >> "%~dp0result.txt"
del "%~dp0windowed-result.txt" >nul 2>&1
start "3cpp" /B "%~dp03cpp.exe" > "%~dp0windowed-result.txt" 2>&1
rem ping as a sleep: "timeout" is an external .exe some minimal Windows
rem setups (and this project's own Wine rehearsal) don't carry, while ping
rem is always present and -n counts the packets, not the seconds after
rem the first (so -n 6 is a 5-second wait).
ping -n 6 127.0.0.1 >nul
taskkill /IM 3cpp.exe >nul 2>&1
ping -n 2 127.0.0.1 >nul
type "%~dp0windowed-result.txt" >> "%~dp0result.txt" 2>nul

type "%~dp0result.txt"
echo.
echo Send back frame.ppm and result.txt -- see README.txt.
