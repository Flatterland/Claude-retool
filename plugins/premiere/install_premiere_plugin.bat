@echo off
echo =======================================================
echo EasyColor Studio - Adobe Premiere Pro Plugin Installer
echo =======================================================

echo 1. Enabling Adobe CEP Extension Debug Mode in Windows Registry...
reg add "HKCU\Software\Adobe\CSXS.10" /v PlayerDebugMode /t REG_SZ /d 1 /f >nul 2>&1
reg add "HKCU\Software\Adobe\CSXS.11" /v PlayerDebugMode /t REG_SZ /d 1 /f >nul 2>&1
reg add "HKCU\Software\Adobe\CSXS.12" /v PlayerDebugMode /t REG_SZ /d 1 /f >nul 2>&1
reg add "HKCU\Software\Adobe\CSXS.13" /v PlayerDebugMode /t REG_SZ /d 1 /f >nul 2>&1
reg add "HKCU\Software\Adobe\CSXS.14" /v PlayerDebugMode /t REG_SZ /d 1 /f >nul 2>&1
reg add "HKCU\Software\Adobe\CSXS.15" /v PlayerDebugMode /t REG_SZ /d 1 /f >nul 2>&1
reg add "HKCU\Software\Adobe\CSXS.16" /v PlayerDebugMode /t REG_SZ /d 1 /f >nul 2>&1

echo 2. Installing Plugin to Adobe CEP Extensions directory...
set "TARGET_DIR=%APPDATA%\Adobe\CEP\extensions\com.flatterland.easycolor"

if not exist "%APPDATA%\Adobe\CEP\extensions" (
    mkdir "%APPDATA%\Adobe\CEP\extensions"
)

xcopy /E /I /Y "%~dp0com.flatterland.easycolor" "%TARGET_DIR%" >nul

echo.
echo =======================================================
echo [SUCCESS] EasyColor Premiere Pro Plugin Installed!
echo.
echo To use in Adobe Premiere Pro:
echo   1. Launch or restart Adobe Premiere Pro
echo   2. Go to: Window ^> Extensions ^> EasyColor Studio
echo   3. Grade your footage in realtime and click 'Apply Grade to Selected Clip'!
echo =======================================================
pause
