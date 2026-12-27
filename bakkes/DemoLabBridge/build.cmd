@echo off
setlocal
set "BM_SDK=%APPDATA%\bakkesmod\bakkesmod\bakkesmodsdk"
set "BM_VCVARS=D:\All\VS\VC\Auxiliary\Build\vcvars64.bat"

if not exist "%BM_SDK%\lib\pluginsdk.lib" (
    echo BakkesMod SDK not found at "%BM_SDK%".
    exit /b 1
)
if not exist "%BM_VCVARS%" (
    echo Visual Studio environment script not found at "%BM_VCVARS%".
    exit /b 1
)
set "PATH=%ProgramFiles(x86)%\Microsoft Visual Studio\Installer;%PATH%"
call "%BM_VCVARS%" -vcvars_ver=14.50
if errorlevel 1 exit /b 1

pushd "%~dp0"
if errorlevel 1 exit /b 1
set "BM_OUTPUT=..\..\vendor\bakkes"
if not exist "%BM_OUTPUT%" mkdir "%BM_OUTPUT%"
if not exist "%BM_OUTPUT%" goto failed

set "IMGUI_DIR=%TEMP%\demolab-imgui-%RANDOM%-%RANDOM%"
mkdir "%IMGUI_DIR%" || goto failed
tar -xf "%BM_SDK%\imgui_bm.zip" -C "%IMGUI_DIR%" || goto failed
set "GUI=%IMGUI_DIR%\imgui"
rem Without this define, std::mutex crashes the game on PCs whose Visual C++ runtime is older than 14.40.
cl.exe /nologo /std:c++20 /MD /D_DISABLE_CONSTEXPR_MUTEX_CONSTRUCTOR /O2 /EHsc /utf-8 /LD /I"%BM_SDK%\include" /I"%GUI%" "%GUI%\imgui.cpp" "%GUI%\imgui_draw.cpp" "%GUI%\imgui_widgets.cpp" DemoLabBridge.cpp ^
    /link /INCREMENTAL:NO /MACHINE:X64 /IMPLIB:"DemoLabBridge.lib" ^
    /OUT:"%BM_OUTPUT%\DemoLabBridge.dll" "%BM_SDK%\lib\pluginsdk.lib" Kernel32.lib Shell32.lib Ole32.lib User32.lib Imm32.lib
set "BM_BUILD_RESULT=%ERRORLEVEL%"
del /q imgui.obj imgui_draw.obj imgui_widgets.obj DemoLabBridge.obj DemoLabBridge.exp DemoLabBridge.lib 2>nul
popd
exit /b %BM_BUILD_RESULT%

:failed
popd
exit /b 1
