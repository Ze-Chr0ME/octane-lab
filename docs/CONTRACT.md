# Octane Lab: contract

Do not change an interface here without updating this file.

This is a Windows Electron desktop app in vanilla JS: no framework, no bundler, CommonJS in main, and plain `<script>` files in the renderer.
The app began as a port of DemoLab. Since 2026-12-23 it has its own name and its own renderer. Four internal names stay because
existing installs depend on them: the data folder `rl-demolab`, the app id, the BakkesMod plugin `DemoLabBridge` and the hidden desktops `DemoLab-*`.

Principle: parse each replay once into a compact model, then compute every stat from that model when shown.

## Safety rules (hard)

- Read replay files only. Never write to, move or delete anything in the Rocket League folders.
- Never touch the Rocket League process, except through the BakkesMod plugin bridge for clip recording (docs/CLIPS.md, user-approved 2026-11-18). Analysis itself needs no game integration.
- Unattended verification must be hidden or offscreen only: never show or focus a window, play media, or record the screen.
- Make no network requests, except the app's own update check (`src/lib/updater.js`), the localhost RCON call and the BakkesMod update check and download described in docs/CLIPS.md.

## Layout

| Path | What it holds |
|---|---|
| `src/main.js`, `src/preload.js`, `src/lib/*.js` | Window, IPC, settings, replay store |
| `src/lib/progress.js`, `trophies.js`, `challenges.js` | Trophies, XP, weekly challenges, records, play patterns, people, sessions |
| `src/lib/rl/extract.js`, `field.js` | Replay to compact model |
| `src/lib/rl/analysis/*.js` | Stats from the model |
| `src/lib/clips/*.js` | Recording, montages, Match History (docs/CLIPS.md) |
| `src/renderer/core.js` | Element helpers, formatting, dialogs, popovers, themes, router (`PAGES`, `go`, `redraw`) |
| `src/renderer/data.js` | Arena and mode names, filters, the `STATS` definitions, charts, loading |
| `src/renderer/<page>.js` | One file per page; `download.js` is the Get matches button, `card.js` the player card, `boot.js` the top bar and start-up |
| `src/renderer/pitch.js` | The pitch on the Session page: goal flights in perspective, and the one-line story of a session |
| `src/renderer/fonts/` | Saira, plus Exo 2 for Cyrillic (SIL OFL 1.1, `OFL.txt`), bundled so nothing is loaded from the network |

Renderer scripts share one global scope and load in the order of `index.html`, so top-level names must be unique across files.

Tests: `node --test test/*.test.js` (Node 24). There is no test framework beyond `node:test`.

## Data sources

- Replay folders are auto-detected. Read the Documents folder from registry
  `HKCU\Software\Microsoft\Windows\CurrentVersion\Explorer\User Shell Folders` value `Personal` (often OneDrive) and expand env vars,
  falling back to `%USERPROFILE%\Documents`. Then scan `My Games\Rocket League\TAGame\Demos` (Steam) and `...\DemosEpic` (Epic).
  Extra folders come from `settings.replayDirs`.
- Parser: `vendor/rrrocket/rrrocket.exe` (v0.11.9, boxcars). `rrrocket -n <file>` prints JSON with network frames to stdout,
  in ~120–250 ms producing 15–25 MB of output. Parse in a worker, never on the main thread.

## Data dir

`%APPDATA%\rl-demolab\` (`app.setName('rl-demolab')`).

```
parsed/<replayId>.json   compact Model (below), written by the parse worker
index.json               { v, entries: { [replayId]: { file, mtimeMs, size, modelV, summary: HeaderSummary } } }
settings.json
```

`replayId` = header `properties.Id` (32 hex chars, uppercase). A file is re-parsed when its `mtimeMs`/`size` changes, or when
`MODEL_VERSION` (exported by `extract.js`) is higher than the stored `modelV`. A failed parse is recorded as `{ error }` in the
index (`{ error, appV }`) and is retried when the file, `MODEL_VERSION` or the app version changes. Transient errors (timeout, spawn
failure, pool closed, OOM) are never recorded. A second file with an already indexed id gets a `dup:` entry (`{ file, dupOf }`).
Entries also cache `summary.view` for the default player (`who`, `viewV` = `ANALYSIS_V` in store.js).

## Compact Model (`extract.js`, `MODEL_VERSION = 7`)

`extract(rrrocketJson, { file }) -> Model`. A pure function: no I/O.

```js
Model = {
  v: 7 /* MODEL_VERSION */, id, guid /* string|null, header MatchGUID with GRI fallback */, file,
  map /* MapName e.g. "Paname_Dusk_P" */, date /* ISO string; header Date "YYYY-MM-DD HH-MM-SS" is local time */,
  matchType /* header MatchType e.g. "Online", "Private", "Offline" */,
  playlist /* Playlist|null */, region /* string|null, replicated server region such as "EU" */,
  teamSize, duration /* game-clock seconds of play, header TotalSecondsPlayed; use for per-minute rates only */,
  replayEnd /* replay seconds of the last network frame; event/track `t` and highlight start/end are bounded by this, never by duration */, overtime /* bool */, overtimeStart /* replay seconds when OT began | null */,
  forfeit /* bool, started and ended with regulation time remaining */,
  regulationEnd /* replay seconds when the replicated game clock (GameEvent SecondsRemaining) first reached 0 after running; null if unknown. Clutch saves are judged against this, not replayEnd (which includes goal replays and post-game screens) */,
  score: [blue, orange], winner: 0|1|null, // team 0 = blue = defends y < 0
  players: [{ id, name, platform /* "Epic"|"Steam"|"PS4"|"XboxOne"|"Switch"|"Unknown" */, team: 0|1, bot,
              score, goals, assists, saves, shots, car /* body name|null */, pri /* PlayerPRI */ }],
  // id: stable cross-replay identity: "epic:<EpicAccountId>" | "steam:<Uid>" | "<platform>:<OnlineID>" | "name:<Name>" for bots/unknown
  goals: [{ t, frame, team, scorer /* player id|null */, assister /* id|null */, ballSpeed /* km/h at goal|null */ }],
  events: [{ type: "shot"|"save"|"epicSave"|"assist"|"demo"|"aerialGoal"|"backwardsGoal"|"bicycleGoal"|"longGoal"|"turtleGoal"|"poolShot"|"lowFive"|"highFive"|"other"|
                   "aerialHit"|"bicycleHit"|"center"|"clear"|"flipReset",
             t, frame, player /* id|null */, victim /* id, demo only; from Car_TA:ReplicatedDemolish*, one event per demolition, player (attacker) can be null for goal-explosion demos */, raw /* original stat name */ }],
  touches: [{ t, frame, player, team }],          // best effort: ball hits attributed to a car
  pickups: [{ t, frame, player, big /* bool */, pad: [x,y] }], // resolved standard pad coordinates in uu, absent on older models
  kickoffs: [{ t, frame }],                          // each kickoff countdown end (ball at centre, play resumes)
  tracks: {
    hz: 10,
    t: [ ... ],                       // seconds since replay start, one per sample
    ball: [x,y,z, x,y,z, ...],        // ints (uu), 3 per sample; null triple when ball absent
    cars: { [playerId]: { p: [x,y,z,...] /* ints, nulls when no car (demoed, respawning) */,
                          yaw: [deg ints], boost: [0..100 ints], ss: [0|1 supersonic] } }
  },
  // computed at full replay frame rate, because 10 Hz sampling is too coarse for these
  full: { [playerId]: { boostUsed /* 0-100 scale units */, boostCollected, bigPads, smallPads, stolenBigPads,
                        timeZeroBoost, timeFullBoost, timeSupersonic, timeGround, timeLowAir, timeHighAir /* z>~650 */,
                        distance /* uu */, timePlayed } }
}

Playlist = { id /* int */, name /* string */, ranked /* bool */,
  category: "duel"|"doubles"|"standard"|"chaos"|"hoops"|"rumble"|"dropshot"|"snowday"|"heatseeker"|"private"|"tournament"|"other" }
PlayerPRI = {
  aerialHits, bicycleHits, centers, clears, firstTouches, flipResets, dodges, selfDemos, // final integer counts, zero if absent
  ping /* number|null, time-weighted ms while replicated */,
  partyLeader /* model player ID|null */, steering /* number|null, sensitivity multiplier */,
  title /* string|null, replicated title key */, clubId /* string|null, decimal ID */,
  carBody /* int|null, own-team body product ID */,
  camera /* null or { fov, height, angle, distance, stiffness, swivel, transition }, all numbers */,
  ballCamPct /* number|null, 0..100 percent of car-present time, null if toggle was never replicated */,
  distractedSec /* number, seconds with bIsDistracted true */
}
```

Unknown playlist IDs use the name `Playlist <id>`, `ranked: false`, and a category based on team size (1–4 maps to duel, doubles, standard, chaos respectively). Team size comes from the header with replicated MaxTeamSize as a fallback.

Camera FOV and angle are in degrees, height and distance in Unreal units, and stiffness, swivel speed, and transition speed are in-game setting values. PRI has the same shape for humans and bots. The five mechanics event types emit once per counter increment. The first observed value emits an event only when it equals 1. A higher first value establishes a baseline.

Field reference (`field.js` exports these): x ∈ [-4096, 4096], y ∈ [-5120, 5120] (goal lines), z ∈ [0, 2044]. Supersonic ≥ 2200 uu/s.
Ball radius ≈ 93. Team 0 (blue) defends y < 0. Also export `BOOST_PADS` (34 standard soccar pad positions with `big` flag).

## Analytics (`src/lib/rl/analysis/index.js`)

Pure functions: no Electron, no I/O. `m` = Model, `me` = player id.

```js
summarize(m, me) -> MatchSummary = { id, date, map, matchType, playlist, teamSize, duration, overtime, team, won /* bool|null */,
  forfeit /* bool */, solo /* bool|null */, partySize /* includes me, number|null */, shortHanded /* my team had a shortage */,
  score: { mine, theirs }, me: PlayerLine|null, highlightCount, bestStars,
  feats: { kinds: { [highlight kind]: count }, maxDeficit, topGoalSpeed /* km/h */, fastestGoal /* s after kickoff */, mvp, best, people } }
scoreboard(m) -> { teams: [{ team, won, goals, players: [PlayerLine] }],
  context: { forfeit, leavers: [{ id, team, at /* last car sample in replay seconds */ }],
    shortHanded: [{ team, from, to /* replay seconds */ }] } }
PlayerLine = { id, name, platform, team, bot, score, goals, assists, saves, shots, shootingPct, demos, demosTaken,
  boost: { bpm /* used per minute */, avg /* mean amount */, collected, bigPads, smallPads, stolen, pctZero, pctFull },
  movement: { avgSpeed /* uu/s */, pctSupersonic, pctGround, pctLowAir, pctHighAir, distance },
  positioning: { pctDefThird, pctMidThird, pctOffThird, pctBehindBall, pctAheadBall, pctLastBack, pctFirstMan, avgDistToBall },
  touches, timePlayed /* s */, rating /* lobby-relative, 1.00 = average, see below */, ratingParts: { score, impact },
  mechanics: { aerialHits, bicycleHits, centers, clears, firstTouches, flipResets, dodges },
  profile: { camera, ballCamPct, steering, ping, carBody, title, partyLeader },
  rotation: { pctFirst, pctSecond, pctThird, doubleCommits, doubleCommitsPerMin },
  party: [teammateId] /* other teammates in the player's party */ }
timeline(m) -> [{ t, kind: "goal"|"demo"|"save"|"epicSave"|"shot"|"kickoff", team, player, victim?, score?: [b,o] }]
highlights(m, me, { raw = false } = {}) -> [Highlight]   Highlight = { id, kind, label, stars /*1..3*/, t, start, end /*seconds*/, player, team, detail, blooper?, also?, kinds? }
  // Default: one highlight per moment. Same-family highlights (goal-type, save-type) by the player within 1 s merge into the best one
  // (more specific wins a star tie); `also` lists the other labels, `kinds` every merged kind. { raw: true } returns them unmerged.
  // kinds: goal, aerialGoal (scorer car z>300 at last touch), longGoal (last touch >= 4000 uu from goal), assist,
  // save, epicSave, demo, multiDemo (>=2 demos by player within 10 s), clutchSave (save in last 10 s or OT while leading/tied), overtimeGoal,
  // flipResetGoal, bicycleGoal, ceilingShot, doubleTap, zeroSecondGoal, powerShot, demoGoal, soloGoal, passingGoal, ownGoal (blooper: true)
concededReview(m, me) -> [ConcedeEntry]  // one per goal against my team
  ConcedeEntry = { t, scorer, myDist /* to own goal */, myBoost, lastBack /* id */, wasLastBack, tags: [ "noBoost"|"doubleCommit"|
    "aheadOfBall"|"demoed"|"outOfPosition"|"overcommit"|"teammateLastBack"|"missedSave" ], snapshot: { t, ball:[x,y,z], cars: {id:[x,y,z]} } }
kickoffs(m, me) -> [{ t, mine /* I was the nearest to ball on my team */, firstTouchTeam, goalWithin5s: team|null,
  spawn: "diagonal"|"offCenter"|"back"|null, role: "went"|"cheat"|"back"|null }]
heatPoints(m, { player=null, kind: "position"|"touches"|"goals"|"shots"|"demos" }) -> [{ x, y, z, t, player }]
aggregate(summaries: MatchSummary[]) -> Overview = { matches, wins, losses, winRate, goals, assists, saves, shots, demos,
  perGame: {...}, byMap: { [map]: {matches, wins} }, byTeamSize: {...},
  byPlaylist: { [playlistName /* or "Unknown" */]: {matches, wins} }, recent: [MatchSummary(last 20)] }
MatchDetail = {
  demoMatrix: { [attackerId]: { [victimId]: count } },
  boost: { series: [{ t, avg: [blue, orange] /* averages may be null */ }],
    pads: [{ team, half: "own"|"opp", big, small }], stolenBig: [blue, orange], starved: [{ team, from, to }] },
  pressure: { bins: [{ t0, t1, share: [blue, orange] /* fractions in each team's attacking half */ }],
    markers: [{ t, kind: "goal"|"shot", team }] },
  touches: { byPlayer: { [id]: { ground, wall, ceiling, aerial, power, dribble } },
    list: [{ t, player, kind: "ground"|"wall"|"ceiling"|"aerial", power /* bool */ }] },
  scored: [{ t, scorer, assister, ballSpeed, origin /* [x,y,z]|null */, chain: [{ player, t }], solo /* bool */ }]
}
```

Rating gives equal weight to the lobby-relative score and impact rates in `ratingParts`. Impact is
`goals + 0.75 * assists + 0.6 * saves + 0.2 * shots + 0.1 * demos`. Compute both rates per minute played and divide each
by its mean among non-bot players who played at least 30 seconds. Use match duration when both sampled and full-rate play time are unavailable.
Players below 30 seconds get null components and rating. A component is null when its lobby mean is zero. The rating uses the available
component if one is null and is null if both are null. The result is clamped to [0, 3], with 1.00 representing the lobby average.

Mechanics and profile use null for unavailable PRI fields. Rotation percentages use sampled car-present time,
with middle position measured only while three cars are present on the team. Rotation fields are null when unavailable.
Short-handed intervals start at or after the first kickoff and last over ten seconds. Car gaps under four seconds count as present.

A zero-second goal is scored at or after the known regulation clock expiry and before overtime, if overtime has a known start.
Scored touch chains stop at the last opposing touch, previous goal or kickoff, or eight seconds before the goal, whichever is latest.
Each consecutive run by one player keeps its latest touch, with up to four runs returned in chronological order.
Passing goals use distinct teammates who touched the ball within four seconds of the goal. Solo goals have a scorer-only chain whose first touch was on the scorer's own half of the field.
The missed-save tag requires last-back position within 2500 uu of goal at the review snapshot and a touch in the last 2.5 seconds before conceding.

## Platform IPC (`window.rlAPI`, exposed by `src/preload.js`)

Every method returns a Promise unless marked sync.

```js
env() -> { dataDir, replayDirs: [string], rrrocketFound, version }
profile() -> { id, name, platform }  // settings.meId, else the most frequent non-bot player across parsed replays
summaries(who?) -> [MatchSummary]      // for any player, newest first
progress(who?) -> Progress             // see below
lobby(who?) -> [{ id, date, duration, playlist, teamSize, matchType, won, me: PlayerLine }]  // everyone else in `who`'s matches
goals([matchId], who?) -> [{ matchId, t, scorer, ours, mine, path: [[x, y, z]] }]  // ball flight before each goal, `who` attacks +x; no Dropshot or Hoops
saveCard(pngDataUrl) -> path | null    // Pictures\Octane Lab, clipboard, Explorer; null in hidden mode
getSettings() / setSettings(patch) -> Settings  // { meId, replayDirs: [], ui: {...renderer-owned free-form} }
listMatches() -> [MatchSummary]        // for profile().id, newest first; summaries cached in index.json
match(id, who?) -> { summary, scoreboard, timeline, highlights, review, kickoffs, players, goals, map, date, duration, detail: MatchDetail }
replay(id) -> { tracks, players, goals, events, touches, map, duration }  // for 2D replay
heat({ player?, kind, map? }) -> [{ x, y, z, t, player, matchId }]      // across all matches
players() -> [{ id, name, platform, matches, lastSeen }]
allHighlights(who?) -> [{ matchId, date, map, ...Highlight }]
matches(who?) -> [{ summary, scoreboard: { teams: [{ team, players: [{ id, name, team }] }] }, review, goals: [{ t }] }]  // bulk compact details for every match `who` played, newest first, from the derived cache
rescan() -> { added, updated, failed }
importReplay() -> { added, skipped }   // file picker; skips replay ids already indexed, else copies into dataDir/imported/ and parses it
openReplayFolder(), reveal(path)
onMatchAdded(cb) -> unsubscribe        // debounced: one { ids: [string] } event per scan burst
onScanProgress(cb) -> unsubscribe      // { done, total, current }
getZoom() / setZoom(z)                 // sync, webFrame
```

Main keeps only `index.json` summaries in memory. It loads `parsed/<id>.json` on demand, with an LRU of 8 models.

### Progress (`src/lib/progress.js`)

A pure function of the summaries, so nothing is stored and a new replay simply changes the result. Private and offline matches never count.
Dropshot shots are left out everywhere, because every hit on the floor counts as a shot there.

- `trophies`: 51 trophies with five tiers each (copper, silver, gold, diamond, titanium): `{ id, name, desc, group, icon, unit, tiers, value, tier, from, next, unlocked: [{ tier, date, matchId }] }`.
- `level`, `earned`, `rules`: XP from matches, trophies and challenges. Level n needs 500 + 100 (n - 1) XP, at most 3000.
- `week`, `pastWeeks`: three challenges per week, Monday to Sunday local time, picked from the date so every PC gets the same ones.
- `records`, `patterns`, `people` (met at least twice), `sessions` (split by a 45-minute break), `streak`.

The renderer stores which tiers it already announced in `settings.ui.trophySeen` and `settings.ui.challengeSeen`.

## Hidden screenshot mode (verification)

`electron . --screenshot=<abs png> --route=#/overview --size=1600x1000` opens a hidden offscreen window,
waits for fonts plus 1.5 s idle, saves the PNG and exits, with a 30 s hard timeout. `dialog.showErrorBox` is a no-op in this mode,
and stdout/stderr EPIPE errors are swallowed. Settings changes are not saved. `--mock` points userData at a temp dir seeded from `test/fixtures`.
