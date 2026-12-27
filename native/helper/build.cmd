@echo off
setlocal
set "VCVARS=D:\All\VS\VC\Auxiliary\Build\vcvars64.bat"
if not exist "%VCVARS%" (
    echo Visual Studio environment script not found at "%VCVARS%".
    exit /b 1
)
set "PATH=%ProgramFiles(x86)%\Microsoft Visual Studio\Installer;%PATH%"
call "%VCVARS%" -vcvars_ver=14.50 >nul
if errorlevel 1 exit /b 1
pushd "%~dp0"
if not exist "..\..\vendor\helper" mkdir "..\..\vendor\helper"
cl.exe /nologo /std:c++20 /MT /O2 /EHsc /utf-8 rl-helper.cpp /link /OUT:"..\..\vendor\helper\rl-helper.exe" Ole32.lib User32.lib
set "RESULT=%ERRORLEVEL%"
del /q rl-helper.obj 2>nul
popd
exit /b %RESULT%
