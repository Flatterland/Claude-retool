@echo off
echo =======================================================
echo Building EasyColor Studio Windows Setup Executable (.exe)
echo With CUDA Hardware Acceleration and 4:2:2 10-Bit Support
echo =======================================================

cd %~dp0
echo Installing dependencies...
call npm install

echo Building Windows NSIS Setup & Portable Binary...
call npm run build:win

echo.
echo =======================================================
echo Build complete!
echo Output setup file: dist\EasyColor Studio Setup 1.0.0.exe
echo Output portable file: dist\EasyColor Studio 1.0.0.exe
echo =======================================================
pause
