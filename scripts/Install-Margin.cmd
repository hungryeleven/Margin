@echo off
setlocal EnableExtensions DisableDelayedExpansion
rem Keep commands ASCII. Some versions of cmd split UTF-8 lines under redirection.
set "PROFILE=desktop"
if /i "%~1"=="--web" set "PROFILE=web"
set "PKG=%~dp0dsh-margin.tgz"
set "DSH_BIN=%LOCALAPPDATA%\Programs\DeepSeek Harness\resources\runtime\cli\bin\dsh.cmd"
if exist "%DSH_BIN%" goto available
where.exe dsh >nul 2>nul
if errorlevel 1 goto missing
set "DSH_BIN=dsh"
:available
if not exist "%PKG%" goto archive
echo Margin 0.2.0 - DeepSeek Harness ^(%PROFILE%^)
echo Upgrading? Back up your reading library and keep your previous installer first.
echo First open DSH once, then fully quit it via Application - Exit.
echo Press any key to install Margin, or close this window to cancel.
if /i not "%~2"=="--batch" pause
call "%DSH_BIN%" plugin --profile %PROFILE% add "%PKG%"
if errorlevel 1 goto failed
echo Installed. Open DSH and select Margin in the sidebar.
if /i not "%~2"=="--batch" pause
exit /b 0
:missing
echo DSH was not found. Install and open DeepSeek Harness first.
echo For offline reading, open Margin.html instead.
goto stop
:archive
echo Missing dsh-margin.tgz. Extract the whole ZIP before installing.
goto stop
:failed
echo Installation failed. Check the DSH version and the message above.
:stop
if /i not "%~2"=="--batch" pause
exit /b 1
