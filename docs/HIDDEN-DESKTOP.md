# Hidden desktop (experimental default)

Close Rocket League and BakkesMod before recording. DemoLab checks the Epic v2 install journal
against available BakkesMod compatibility information. An unsupported build stops before launch.
The native helper creates a random Win32 desktop and starts both programs there with a job object.
It never switches the input desktop. Closing the helper ends its own process tree, even when
the normal close-game preference is off. A manual Watch in game action still opens a visible game.

BakkesMod finds the Epic build in launcher v1 manifests or Legendary's `installed.json`. Launcher v2 writes neither,
so BakkesMod would treat every build as unsupported. DemoLab writes the installed build to
`%USERPROFILE%\.config\legendary\installed.json` while BakkesMod starts and removes it afterwards. BakkesMod still
makes the compatibility decision, with Safe Mode on or off. It logs the result to `%TEMP%\injectorlog.log`.

An inactive desktop does not isolate `ClipCursor`: it confines the real cursor from any desktop. The helper replaces
`ClipCursor`, `SetCursorPos` and `SwitchDesktop` with functions that do nothing in every process of the session, and ends the session
if it cannot do so in the game. Never test the game with a helper that lacks this guard.

Windows Graphics Capture failed on the inactive desktop during testing. The bridge instead uses
a BakkesMod ImGui callback to read the current single-sample DX11 render target before drawing
overlays. The matching desktop name, frame size, pixel format and frame count are reported under
`video` in the status file. FFmpeg consumes raw frames over the matching local named pipe.
Encoder probing uses synthetic video. When no FFmpeg override is configured, an installed FFmpeg
with working NVENC can handle these frames even if the bundled version requires a newer driver.
A missing helper, missing renderer or mismatched desktop stops recording without switching to
window or monitor capture. The existing WASAPI endpoint mute and loopback rules still apply.

## Download Match History

The download button uses a separate hidden session regardless of clip settings. Close Rocket
League and BakkesMod first. After compatibility checks, DemoLab temporarily closes Epic
in the current Windows session. If the launcher was running, DemoLab starts it in the
tray after restoring launch options, including on failure or cancellation. If Epic
reappears during setup, the scan stops to avoid opening the game on the input desktop.
The helper starts Epic directly with the game URI inside the private
job. This job has no `JOB_OBJECT_UILIMIT_DESKTOP`, unlike the recording one: Epic v2 runs on WebView2, whose sandbox
needs `CreateDesktop`, and with the limit Epic hangs before it starts the game. The bridge must report the matching desktop before the scan sends a history request.
No video pipe or rendering overlay is needed. Cancelling or quitting DemoLab closes the
job and restores the previous Epic launch arguments. A forced app termination can skip
settings restoration. Check the Rocket League launch options before playing online if
DemoLab crashes during a download.

## Testing without Rocket League

Build the helper with `native\helper\build.cmd` and the plugin with `bakkes\DemoLabBridge\build.cmd`.
From the project root in an x64 Visual Studio developer command prompt, run

```bat
cl /std:c++20 /EHsc /O2 /I"bakkes\DemoLabBridge" native\helper\video-test.cpp /Fo"%TEMP%\demolab-test.obj" /Fe"%TEMP%\demolab-test.exe" d3d11.lib user32.lib
node native/helper/video-smoke.js "%TEMP%\demolab-test.exe"
```

This test generates changing colors on a DX11 render target, streams two clips through
the same pipe, exports MP4s and thumbnails to a new temporary directory and compares
decoded frame hashes. It exercises the capture and encoding path independently of
BakkesMod. Replay playback, input isolation and audio still need a real game test
with a supported build.
