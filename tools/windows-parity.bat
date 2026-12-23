@echo off
set SDL_OPENGL_ES_DRIVER=1
"%~dp03cpp.exe" --test "%~dp0frame.ppm" > "%~dp0result.txt" 2>&1
type "%~dp0result.txt"
