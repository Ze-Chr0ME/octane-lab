<h1 align="center"><a href="https://github.com/Ze-Chr0ME/octane-lab/releases/latest"><img src="docs/images/banner.webp" alt="Octane Lab: stats, trophies, 2D replays and highlight clips from your own Rocket League replays"></a></h1>

<p align="center">
  <a href="https://github.com/Ze-Chr0ME/octane-lab/releases/latest"><img src="https://img.shields.io/badge/Download_for_Windows-1878f2?style=for-the-badge" alt="Download for Windows" height="36"></a>
</p>
<p align="center">
  <a href="https://github.com/Ze-Chr0ME/octane-lab/releases/latest"><img src="https://img.shields.io/github/v/release/Ze-Chr0ME/octane-lab?label=version&color=1878f2" alt="Latest version"></a>
  <img src="https://img.shields.io/badge/Windows-10_and_11-1878f2" alt="Windows 10 and 11">
  <img src="https://img.shields.io/badge/updates-automatic-ff7d1a" alt="Automatic updates">
</p>
<p align="center"><a href="#what-you-get">What you get</a> · <a href="#install">Install</a> · <a href="#optional-get-matches-and-clips">Get matches and clips</a> · <a href="#if-something-goes-wrong">Help</a> · <a href="#run-from-the-source">Source</a></p>

Rocket League saves replays, but shows you little about how you played. Octane Lab reads them and tells you what wins your matches, what loses them, and which moments are worth keeping.

## What you get

**Watch any match from above.** Every car, its boost and the ball, with each goal marked on the timeline.

![A goal played back in the 2D replay: the cars and the ball move across the field, and the score goes from 7–4 to 8–4](docs/images/replay.webp)

**See why you conceded.** Each goal against you, two seconds before it went in, with what went wrong: low boost, a double commit, being out of position and more.

![Three conceded goals drawn on small fields, tagged Teammate was last back, Double commit, Low boost and Ahead of the ball](docs/images/goals-conceded.webp)

<table>
<tr>
<td width="50%" valign="top"><a href="docs/images/scoreboard.webp"><img src="docs/images/scoreboard.webp" alt="Match page with the final score, your stats and both teams"></a><br><b>Every match in detail</b><br>Rating, K/D, boost and speed for each player.</td>
<td width="50%" valign="top"><a href="docs/images/play-patterns.webp"><img src="docs/images/play-patterns.webp" alt="Bar charts of win rate by hour, weekday, match number and previous result"></a><br><b>When you play best</b><br>Win rate by hour, by day and as a session goes on.</td>
</tr>
<tr>
<td width="50%" valign="top"><a href="docs/images/trophies.webp"><img src="docs/images/trophies.webp" alt="Trophies page with level 23 and progress towards each trophy"></a><br><b>Trophies and levels</b><br>Earn XP, climb from Copper to Titanium, and take on challenges.</td>
<td width="50%" valign="top"><a href="docs/images/heatmap.webp"><img src="docs/images/heatmap.webp" alt="Heatmap of where a player spent the match"></a><br><b>Heatmaps</b><br>Where you, your team and the ball spent the match.</td>
</tr>
<tr>
<td width="50%" valign="top"><a href="docs/images/clips.webp"><img src="docs/images/clips.webp" alt="Clips page with five recorded highlights"></a><br><b>Highlight clips</b><br>Your best moments recorded as videos, or joined into a montage.</td>
<td width="50%" valign="top"><a href="docs/images/players.webp"><img src="docs/images/players.webp" alt="Players page with win rates for each teammate"></a><br><b>Teammates and rivals</b><br>Who you win with, and who keeps beating you.</td>
</tr>
</table>

<sub>Player names in the pictures are made up.</sub>

**Your replays stay yours.** They are only read, never changed, and your stats stay on your PC. The app goes online to check for its own updates and, before it starts the game, for BakkesMod updates.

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
