# Octane Lab: auto clipping spec

Shared by the plugin, main-process and renderer workstreams. Only Opus edits it.

## How it works

Clips are recorded from **replays**, never from live matches. The user starts Rocket League themselves in
the mode where BakkesMod loads (offline / no-EAC). Our BakkesMod plugin **DemoLabBridge** drives the
replay viewer: load replay, jump to a frame, set camera, focus a player, hide the HUD. The app captures
the screen with ffmpeg (Desktop Duplication, `ddagrab`) while the replay plays at 1x, then trims and
encodes each clip with timestamps measured from the plugin's status reports.

This replaces the MVP rule "no BakkesMod integration and no screen recording" from CONTRACT.md, for this
feature only. The other safety rules still hold:

- Replay files are read only. The plugin only plays them.
- The app writes into the BakkesMod folder only when the user presses **Install plugin**: it copies
  `DemoLabBridge.dll` into `plugins/` and appends `plugin load demolabbridge` to `cfg/plugins.cfg` when that line is missing.
  It writes no other files there, except `data/demolab/command.json` (below).
- Automated tests never start Rocket League, never record the screen, and never touch the real BakkesMod folder.
  They use a temp directory as the bridge folder and fake the plugin side.
- No network, except the optional RCON call to `127.0.0.1` described under Install.

## Bridge protocol (file IPC)

Bridge folder: `<BakkesMod>/data/demolab/`. The plugin gets it from `gameWrapper->GetDataFolder() / "demolab"` and creates it.
The app's default BakkesMod folder is `%APPDATA%\bakkesmod\bakkesmod`, and the user can override it with the `clips.bakkesDir` setting.
Every file is written atomically (`tmp` file, then rename). JSON is UTF-8. Paths are absolute Windows paths.

### command.json (app writes, plugin reads)

```json
{ "seq": 12, "op": "seek", "frame": 1234 }
```

The plugin checks the file every 50 ms on the game thread. It runs a command once, when `seq` is greater than the
last `seq` it handled. After running it, the plugin sets `status.seq = seq`. If the command failed, `status.error` holds a message;
if it succeeded, `status.error` is `null`.

| op | fields | effect |
|---|---|---|
| `ping` | | nothing, just acks |
| `load` | `path` | `gameWrapper->PlayReplay(path)` (wide string). Acks right away. The app then waits for `inReplay` with the expected `replayId`. |
| `seek` | `frame` | `GetGameEventAsReplay().SkipToFrame(frame)`. Error if not in a replay. |
| `view` | `camera?`, `focus?`, `hud?`, `matchInfo?`, `names?`, `slomo?` | through `GetPlayerController().GetSpectatorHud().GetViewerData()`: `camera` is a camera-mode name, matched exactly or else case-insensitively as a substring against `GetCameraModes()` names; an empty string selects `GetDefaultCameraMode()`. `focus` is a **player name**: the plugin finds the PRI with that name and focuses it with `SetFocusActorString(<PRI unique id string>)`. If `GetFocusCar()`'s PRI name still does not match 300 ms later, it calls `ViewNext()` up to 8 times until it does, and otherwise errors. `hud`, `matchInfo` and `names` are booleans passed to `SetShowReplayHUD`, `SetShowMatchInfoHUD` and `SetShowPlayerNames`. `slomo` is a float passed to `SetSlomo`. Missing fields are left unchanged. |
| `exit` | | leaves the replay to the main menu (`SaveReplayAndExit` is NOT used; use `ExecuteUnrealCommand("disconnect")`). |

### status.json (plugin writes every 50 ms)

```json
{ "plugin": "DemoLabBridge", "version": 1, "seq": 12, "error": null, "now": 1763460000123,
  "inReplay": true, "replayId": "6C4B...", "frame": 1240, "time": 41.37, "fps": 30, "numFrames": 2912,
  "cameraMode": "...", "focus": "...", "focusName": "Player",
  "cameraModes": ["..."], "players": [{ "name": "Player", "id": "Epic|...|0", "team": 1 }] }
```

- `now` is the Unix epoch in ms (`std::chrono::system_clock`), read in the same tick as `frame`.
- `replayId` is `ReplayWrapper::GetId()`. It matches rrrocket's `properties.Id`, compared case-insensitively.
- `frame` is `GetCurrentReplayFrame()`; `time` is `GetReplayTimeElapsed()`. When not in a replay, `inReplay:false` and the replay fields are null.
- The app treats the plugin as **alive** when `now` is within 2 s of its own clock.
- The plugin must never crash the game. It null-checks every wrapper and catches every exception. Malformed JSON is ignored.

## Timing

rrrocket `network_frames.frames[i].time` is the replay world time (it starts near 12 s, not 0). The analysis
highlight `t`/`start`/`end` values use the same clock. For each replay the app runs `rrrocket.exe -n` once more
to get `frameTimes[i]`.

- `frameAt(T)` is the first `i` with `frameTimes[i] >= T`.
- While recording, every status sample with `inReplay` and a valid `frame` gives `offset = now - frameTimes[frame]*1000`.
  `wall(T) = T*1000 + median(offset)`.
- The ffmpeg video start wall time is `startedAt`, measured as in the Valorant recorder: `min(now - out_time)` over the `-progress` reports.
- Clip video range: `from = (wall(h.start) - startedAt)/1000`, `to = (wall(h.end) - startedAt)/1000`, clamped to the recording.

## Record flow (main process)

1. Preflight: ffmpeg is found (`build/ffmpeg/ffmpeg.exe` in dev, `process.resourcesPath/ffmpeg/ffmpeg.exe` packaged, the `clips.ffmpegPath` setting, or PATH),
   the encoder is picked, and the plugin is alive. Each failure has a clear error, for example
   `Start Rocket League with BakkesMod (offline / no-EAC mode) and the Octane Lab plugin loaded`.
2. Group the items by replay. For each replay: get `frameTimes`, `load` it, then wait up to 90 s for `inReplay` and a matching `replayId`.
3. For each highlight, in time order:
   1. `view {camera, focus: <highlight player name>, hud:false, matchInfo:false, names:<setting>}`.
   2. `seek frameAt(h.start - preroll)` and wait until status.frame is within 5 frames.
   3. Start ffmpeg raw capture (mkv, fast hardware encode).
   4. Wait until `frameTimes[status.frame] >= h.end + 0.5`. Timeout: `(h.end - h.start)*3 + 15` s.
      If the frame does not advance for 5 s, error with `Replay paused or not visible`.
   5. Stop ffmpeg (`q`), cut `[from,to]` to the final mp4, and write a jpg thumbnail from the middle.
      Delete the raw file unless `clips.keepRaw` is set.
4. Before recording, the main window is minimized so Rocket League is visible. It is restored afterwards.
   Rocket League should run in borderless or windowed-fullscreen on monitor `clips.outputIdx`.
5. Progress goes on `rl:recordUpdate`: `{state:'running'|'done'|'error'|'cancelled', step, progress 0..1, log?, error?}`.
   Cancel stops ffmpeg and any waiting at once, and deletes the partial files.

## Clip library

The clips folder is `clips.outputDir`, or `<Videos>/Octane Lab` by default (`<Videos>/RL DemoLab` when that folder already exists). The index is `<dataDir>/clips.json`, an array:

```json
{ "id": "<matchId>_<highlightId>_<rand4>", "kind": "clip", "file": "C:\\...\\x.mp4", "thumb": "C:\\...\\x.jpg",
  "title": "Goal", "map": "<map id>", "round": 3, "score": 75, "duration": 9.4, "createdAt": "<ISO>",
  "matchDate": "<ISO>", "matchId": "...", "highlightId": "...", "player": "<name>", "weapons": [], "tags": ["goal"] }
```

Here `round` is the goal count before the highlight plus 1, the same as the adapter's `highlight()`, and `score` is `stars*25`.
`listClips` returns the entries whose `file` exists. `deleteClip` moves the files to the Recycle Bin (`shell.trashItem`) and removes the entry.

## rlAPI additions (preload)

| method | IPC | returns |
|---|---|---|
| `clipStatus()` | `rl:clipStatus` | `{ ffmpeg: path\|null, bakkesDir, bakkesFound, pluginBuilt, pluginInstalled, pluginAlive, inReplay, recording, outputDir }` |
| `installPlugin()` | `rl:installPlugin` | clipStatus after install |
| `record(items, opts)` | `rl:record` | `{count}`. `items = [{matchId, highlightId}]`. Rejects if a job is already running. |
| `cancelRecord()` | `rl:cancelRecord` | `true` |
| `onRecord(cb)` | event `rl:recordUpdate` | unsubscribe fn |
| `listClips()` | `rl:listClips` | entries |
| `deleteClip(id)` | `rl:deleteClip` | `true` |
| `watchInGame(matchId, highlightId)` | `rl:watchInGame` | `true`. Loads the replay if needed, applies `view` like a recording, and seeks to `h.start - preroll`. Nothing is recorded. |
| `openPath(p)` | `rl:openPath` | `shell.openPath` result, for a folder or a clip |

## Settings (`clips` key, defaults)

`{ outputDir: '', bakkesDir: '', ffmpegPath: '', encoder: 'auto', outputIdx: 0, fps: 60, bitrateMbps: 40, audioDevice: null, gameAudio: true, preroll: 1.0, camera: '', showNames: false, keepRaw: false, closeGame: true, capture: 'window', resolution: '1920x1080', rlDir: '', bakkesExe: '' }`

An empty `camera` means the replay's default camera mode. Audio is off by default: ffmpeg `dshow` needs a loopback device such as Stereo Mix.

## Install

`installPlugin` copies `vendor/bakkes/DemoLabBridge.dll` into `<bakkesDir>/plugins/` and appends the `plugin load` line described above.
If Rocket League is running, it also tries RCON as a best effort: it reads `rcon_password`/`rcon_port` from `cfg/config.cfg`,
opens WebSocket `ws://127.0.0.1:<port>`, sends `rcon_password <pw>`, then `plugin load demolabbridge`, and closes after 3 s.
An RCON failure is not an error.

## Auto launch

When `record` or `watchInGame` runs and the plugin is not alive, the app starts the game itself:

1. Run `installPlugin` if the plugin is not installed yet. Pressing Record counts as the user's consent.
2. If the game is running without the plugin, error with `Rocket League is running with anti-cheat. Close it, then press Record again: Octane Lab restarts it in BakkesMod mode.`
   Running means the process `RocketLeague.exe` or `RocketLeague_EAC.exe` exists (`tasklist`). Never kill it.
3. Start `BakkesMod.exe` if it is not running. Look for it at the setting `clips.bakkesExe`, then `C:\Program Files\BakkesMod\BakkesMod.exe`, then `C:\Program Files (x86)\BakkesMod\BakkesMod.exe`. It injects into the game by itself.
   If it is missing, error with `BakkesMod.exe not found`.
4. Start the game without anti-cheat: spawn `<rlDir>\Binaries\Win64\Launcher.exe -noeac -EpicPortal -epicapp=Sugar -epicenv=Prod` (Epic installs; without `-EpicPortal` the Epic build relaunches itself through the Epic launcher **with** anti-cheat, verified 2026-11-19; Steam installs get only `-noeac`), detached and unref'd, with `cwd` set to that folder. Psyonix's launcher then runs `RocketLeague.exe -offline`.
   If `Launcher.exe` is missing, run `RocketLeague.exe -offline` directly.
   To find `rlDir`, check in order: the setting `clips.rlDir`; the Epic manifests in `C:\ProgramData\Epic\EpicGamesLauncher\Data\Manifests\*.item` (JSON, the entry with `AppName` `Sugar`, its `InstallLocation`); then Steam's `libraryfolders.vdf` (app 252950, `steamapps\common\rocketleague`).
5. Wait up to 180 s for the plugin to be alive. Progress step: `Starting Rocket League (no anti-cheat)…`.
   If the game process is gone before then, error with `Rocket League closed during startup`.
   If the plugin never comes up, error with `Rocket League started but the Octane Lab plugin did not answer. Check that BakkesMod injected (its window shows the status).`
6. `load` can fail silently while the game is still on its intro screens. So if `inReplay` with the right `replayId` has not appeared after 25 s, send `load` again, up to 3 tries within the 90 s total.

The app never closes the game. After a job, the game stays open on the replay so that the next Record starts at once.

`clipStatus` adds the fields `rlDir` (string or null), `rlFound`, `rlRunning`, `bakkesExe` (string or null), `bakkesRunning`, `busy` (a record, watch or montage job, or a pending game start) and `canAutoLaunch`.
`canAutoLaunch` is `ffmpeg && bakkesFound && pluginBuilt && rlFound && (bakkesExe || bakkesRunning) && !rlRunning && !busy`. A running BakkesMod is used as is.
A game start continues after Cancel. A new Record during that start waits for it instead of launching again.
Settings add `rlDir: ''` and `bakkesExe: ''`.

## BakkesMod refresh before launch (verified 2026-11-19)

A BakkesMod.exe that was already running did not inject into a newly started game, and an outdated BakkesMod cannot inject at all.
So when the game is **not** running, before step 4 above:

1. Close BakkesMod: `taskkill /IM BakkesMod.exe /F`. The user asked for this. It is the only process the app may kill; the game is never killed.
2. Update check: GET `https://updater.bakkesmod.com/updater/<version>`, where `<version>` is `<bakkesDir>/version.txt` trimmed. **No trailing slash**: the URL with one returns 500.
   The response JSON has `update_required`, `update_info.trainer_version` and `update_info.github_download_url`, with `update_info.download_url` as a fallback, plus `gameinfo.egsbuildids`.
   This adds a second allowed network use, besides RCON: this GET and the zip download. User-approved.
3. If `update_required`: download the zip to a temp dir, extract it with PowerShell `Expand-Archive`, then copy into `<bakkesDir>`:
   - Every file overwrites, **except** any path whose first segment (after normalising `\` to `/`, case-insensitive) is `cfg` or `data` and that already exists.
   - Skip `bakkesmod.log`.
   - Before copying, back up `<bakkesDir>/cfg` to `<dataDir>/bakkes-backup/<version>-<timestamp>/cfg`.
   - Afterwards check that `version.txt` equals `trainer_version`.
   - Progress step: `Updating BakkesMod to <v>…`.
   - Failure (network, zip, or locked file) logs a warning and continues with the installed version.
   Unit-test the copy rule: an existing `cfg/plugins.cfg` must survive. A naive regex already failed here once, by overwriting cfg.
4. Re-run `installPlugin`, because the update may rewrite `plugins/`, then start BakkesMod.exe.

If the game is running, the plugin is not alive, and the newest line `EAC: bAntiCheatEnabled=(False)` in `<Documents>\My Games\Rocket League\TAGame\Logs\Launch.log` says it runs without anti-cheat, restart BakkesMod (steps 1 and 4, no update) and wait 60 s for the plugin.
If that line says `True`, keep the anti-cheat error.

`load` works from the "Click somewhere to start" title screen once the plugin is alive. Verified: `inReplay` after 2 s.

## Changes after the live test (2026-11-19)

- **Camera:** the camera is set after each seek lands, not before it. `SkipToFrame` rebuilds the replay actors, which drops the camera to free cam; a clip came out in free cam. The order per highlight is: wait until frames advance, `seek` (with retries), `view` + focus confirmation, then record.
- **Closing the game:** this replaces "the app never closes the game". After a record job ends (done, error or cancelled), the app closes Rocket League when `clips.closeGame` is set (default `true`). It runs `taskkill /IM RocketLeague.exe` without `/F`, which sends WM_CLOSE. If the game is still running 20 s later, it runs `taskkill /F`. `watchInGame` never closes the game.
- **Highlights:** highlights of one player in the same family that are at most 1 s apart merge into the best one. Families: goal-type kinds, and save / epicSave / clutchSave. Within a merge, more stars wins; on a tie, the more specific label wins. The merged highlight carries `also` (the other labels) and `kinds`. `highlights(m, me, { raw: true })` returns the unmerged list, which only tests use. `ANALYSIS_V` is now 5.

## Background capture and faster close (2026-11-19)

- **Faster close:** `closeGame` now runs `taskkill /IM RocketLeague.exe /F` at once; the earlier WM_CLOSE took over 10 s. It runs after the job's final update is sent, so the "Clips ready" dialog doesn't wait for it. A new job waits for the close in `ensurePlugin`.
- **Capture modes:** `clips.capture` is `'window'` (default) or `'screen'`.
  - `window` uses `gfxcapture=window_exe=(?i)^rocketleague:window_title=(?i)^rocket league:capture_cursor=0:width=-2:height=-2:max_framerate=<fps>` (Windows Graphics Capture) and adds `-fps_mode cfr -r <fps>` to the output. It needs FFmpeg 8 or later; FFmpeg 9.0.2 essentials (gyan.dev) is now bundled in `build/ffmpeg`.
  - The window match uses both the exe and the title, because exe-only matching picked a helper window: for `explorer` it picked the taskbar, which cannot be captured (0x80070057).
  - The game is launched with `-windowed -ResX=W -ResY=H` from `clips.resolution` (default `1920x1080`). Octane Lab doesn't minimize itself. Other windows may cover the game; a minimized game stops drawing. The game saves these launch values as its own display settings, so before a windowed launch DemoLab copies `ResX`, `ResY`, `Fullscreen` and `Borderless` from `[SystemSettings]` in `TAGame/Config/TASystemSettings.ini` to `TASystemSettings.demolab-display.json` next to it. It writes them back once the game is closed, after the job or at the next DemoLab start, and then deletes the backup.
  - `screen` keeps the earlier `ddagrab` behaviour: whole monitor, Octane Lab minimizes itself.
- Encoder probing still uses `ddagrab`. Both sources give d3d11 frames, so the encoder filter chains are shared. A card can still accept one source and refuse the other, so when the hardware encoder fails during a recording, the clip is recorded again with `libx264`, which also does the rest of the job.

## Game sound, muting and hidden game window

Before each capture, Octane Lab looks up the output used by Rocket League's active Windows audio session. If the session is missing, Octane Lab logs a warning and continues with video. For background capture, leave Rocket League's **Audio → Mute on Unfocused** setting off.

Game sound uses WASAPI loopback and includes any apps sharing Rocket League's output. **Silent while recording** keeps the playback output muted through the recording job and restores its previous state afterward. With a virtual mixer, set **Playback output to mute** to the physical headset or speakers. DemoLab mutes that device before starting the game and captures audio from Rocket League's own output. Without a set device, the helper's mute-game mode runs from before the launch and mutes the endpoint of Rocket League's first active audio session within about 50 ms, so the intro never plays at full volume. Endpoint mute behavior can vary by audio driver.

The native helper is built with native/helper/build.cmd. Its game-device mode finds the endpoint, loopback streams float PCM to FFmpeg through a named pipe, and mute restores the endpoint state when its standard input closes. FFmpeg records stereo AAC and normalizes game audio toward −18 LUFS on export. The optional DirectShow input retains its original level.

**Keep the game behind** uses the native bury mode in window capture. It runs from before launch through game cleanup and moves Rocket League and BakkesMod behind other windows if they open or take focus on their own.

## Match History scan

The Get matches button in the top bar saves every Match History replay, the game's last 20 online matches, that isn't saved yet. Rocket League downloads these from Psyonix. That only works in a game started through Epic, which hands it a one-time login code, so DemoLab's own direct launch can't be used.

1. `src/lib/clips/epic.js` closes the Epic Games Launcher, because Epic writes its settings back on exit. It adds `-noeac` to Rocket League's launch options in `%LOCALAPPDATA%\EpicGamesLauncher\Saved\Config\WindowsEditor\GameUserSettings.ini` (`<namespace>:<catalogItemId>:Sugar_AdditionalCommands`). Then it starts the game with `com.epicgames.launcher://apps/<namespace>%3A<catalogItemId>%3ASugar?action=launch&silent=true`.
2. BakkesMod is refreshed and started, and the plugin loads.
3. The bridge op `history` starts a job in the plugin. The SDK has no wrapper for this, so `Unreal.h` locates the game's object and name tables (GObjects and GNames) at runtime and calls script functions through `ProcessEvent`, vtable slot 67. The job:
   - gets or creates the `GFxData_MatchHistoryManager_TA` and `GFxData_ReplayManager_TA` UI singletons on the live `GFxDataStore_X`;
   - calls `SyncNewMatches`;
   - for each entry, skips it if `GetReplayForMatchHistoryEntry(MatchGUID)` finds a saved replay. Otherwise it calls `DownloadMatchReplay(index, name)` and waits for `HandleReplayExported`.

   Progress appears in `status.json` under `history`.
4. Octane Lab closes the game and Epic, removes `-noeac` again so normal Play keeps anti-cheat on, and reopens Epic in the tray if it was open.

Debug commands in the F6 console:

- `demolab_find <text>` lists functions with their parameters in `data/demolab/find.txt`.
- `demolab_trace <text>` logs calls in `trace.txt`, and `demolab_untrace` stops it.
- `demolab_history test|list|run` inspects Match History or runs the job.
