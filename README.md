<p align="center"><img src="build/icon.png" width="96" alt=""></p>
<h1 align="center">Octane Lab</h1>
<p align="center"><b>Stats, trophies, 2D replays and highlight clips from your own Rocket League replays.</b></p>
<p align="center"><a href="https://github.com/Ze-Chr0ME/octane-lab/releases/latest"><b>Download for Windows</b></a></p>

Octane Lab reads your replays and shows how you play: sessions and form, stats per mode, trophies with XP and weekly challenges, records, teammates and rivals, heatmaps and a 2D replay. It can also fetch your latest matches and record highlights as video clips.

Your replays are only read, never changed, and your stats stay on your PC. The app goes online to check for its own updates and, before it starts the game, for BakkesMod updates.

## Install

You need Windows 10 or 11, 64-bit.

1. Open the [latest release](https://github.com/Ze-Chr0ME/octane-lab/releases/latest) and download **Octane-Lab-Setup-….exe**.
2. Run it. Windows may say "Windows protected your PC", because the app is not signed with a paid certificate. Click **More info**, then **Run anyway**.
3. Pick a folder and click **Install**, then open **Octane Lab**.

Replays saved on the PC appear by themselves. No replays yet? In Rocket League, open your profile, then **Match History**, and save some matches.

Updates download by themselves and install when you close the app.

## Optional: Get matches and clips

Both start Rocket League out of sight with [BakkesMod](https://bakkesmod.com), so install BakkesMod first, open it once so it can set itself up, then close it.

- **Get matches** saves your last 20 online matches with one click. It needs the Epic Games version of Rocket League.
- **Clips** records highlights as videos. It works with Epic and Steam.

Before you use either, close Rocket League and BakkesMod. During a hidden session the game runs without anti-cheat and cannot play online matches. Your normal launch options are put back afterwards.

## If something goes wrong

| Problem | Try this |
| --- | --- |
| No matches appear | Save a replay in the game, or add your replay folder in **Settings**. |
| It shows the wrong player | Choose yourself in **Settings**, under **You are**. |
| "BakkesMod does not yet support Rocket League…" | The game was just updated. Wait for a BakkesMod update, usually a day or two. |
| Get matches does not finish | Open Epic Games, check that you are signed in, close the game and BakkesMod, then try again. |

## Run from the source

Install [Node.js](https://nodejs.org), then double-click **Start Octane Lab.bat**, or run `npm install` and `npm start`. Clips also need `ffmpeg.exe` and `ffprobe.exe` in `build\ffmpeg` or on your PATH.

- `npm test` runs the tests. The two real-replay tests are skipped, because their replays hold other players' names.
- `npm run dist` builds the installer in `dist\`.
- `npm run release` publishes the version in `package.json` as a GitHub release, which installed copies pick up.

App data is in `%APPDATA%\rl-demolab\`, the app's first name. More detail: [docs/CONTRACT.md](docs/CONTRACT.md), [docs/CLIPS.md](docs/CLIPS.md), [docs/HIDDEN-DESKTOP.md](docs/HIDDEN-DESKTOP.md). Bundled software is listed in [THIRD-PARTY.md](THIRD-PARTY.md).

Not affiliated with Psyonix, Epic Games or BakkesMod.
