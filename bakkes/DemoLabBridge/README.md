# DemoLabBridge

DemoLabBridge is the BakkesMod replay plugin for RL DemoLab. It reads commands and publishes replay status through the file IPC defined in [CLIPS.md](../../docs/CLIPS.md). The bridge lives in the BakkesMod data folder under `demolab`.

On Windows, run `bakkesDemoLabBridgeuild.cmd` from the repository root. The script uses the installed BakkesMod SDK and the x64 MSVC 14.50 toolset in `D:AllVS` to produce `vendorakkesDemoLabBridge.dll`.

For manual testing with the plugin loaded, `demolab_status` logs the current status and `demolab_seek <frame>` seeks within the active replay.

## Replay auto-save

Rocket League only keeps a replay when you press Save Replay. The bridge saves every finished match itself: when `TAGame.GameEvent_Soccar_TA.EventMatchEnded` fires, it stops the recording and exports it to the game's own replay folder (`Documents\My Games\Rocket League\TAGame\DemosEpic`, or `Demos` on Steam). Replays are named after their replay id, the same way the game names them, so saving one by hand as well overwrites the file instead of adding a duplicate. Freeplay and replay viewing are skipped.

Console cvars (F6), saved in `config.cfg`:

- `demolab_autosave 1|0` turns auto-save on or off. It is on by default.
- `demolab_autosave_dir "<folder>"` sets a different output folder. When it is empty, the game's folder is used.
- `demolab_autosave_toast 1|0` turns the "Replay saved" notification on or off.
