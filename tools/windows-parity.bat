@echo off
"%~dp03cpp.exe" --test "%~dp0frame.ppm" > "%~dp0result.txt" 2>&1
type "%~dp0result.txt"
