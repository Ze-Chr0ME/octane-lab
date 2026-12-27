'use strict';
const fs = require('node:fs');
const path = require('node:path');
const { randomBytes } = require('node:crypto');
const { addAbortListener } = require('node:events');
const { performance } = require('node:perf_hooks');
const { setImmediate: nextTurn } = require('node:timers/promises');
const { writeJson } = require('../settings');
const { Bridge, insertPluginLoad, loadViaRcon } = require('./bridge');
const { GameLauncher, canAutoLaunch } = require('./launch');
const { EpicLauncher } = require('./epic');
const { updateBakkes } = require('./bakkesUpdate');
const { isMontageRunning } = require('./montage');
const { readReplayFrames } = require('./replayFrames');
const recorder = require('./recorder');

const startupStep = 'Starting Rocket League (no anti-cheat)…';
const restartStep = 'Restarting BakkesMod…';
const replayTimeout = 'Timed out loading the replay in Rocket League';
const fileExists = p => fs.statSync(p, { throwIfNoEntry: false })?.isFile() === true;
const dirExists = p => fs.statSync(p, { throwIfNoEntry: false })?.isDirectory() === true;
// Clips made before the app was renamed stay in one folder with the new ones.
const defaultOutput = videos => { const old = path.join(videos, 'RL DemoLab'); return fs.existsSync(old) ? old : path.join(videos, 'Octane Lab'); };
const pluginAlive = (s, now = Date.now()) => s?.plugin === 'DemoLabBridge' && Number.isFinite(s.now) && Math.abs(now - s.now) <= 2000;
const replayMatches = (s, id) => pluginAlive(s) && s.inReplay === true && typeof s.replayId === 'string' && s.replayId.toUpperCase() === id.toUpperCase();

function frameAt(frameTimes, t) {
  let lo = 0, hi = frameTimes.length;
  while (lo < hi) {
    const mid = (lo + hi) >>> 1;
    if (frameTimes[mid] < t) lo = mid + 1;
    else hi = mid;
  }
  return lo;
}
function offsetFromSamples(samples, frameTimes) {
  const offsets = [];
  for (const { inReplay, frame, now } of samples) {
    if (inReplay && Number.isInteger(frame) && Number.isFinite(now) && Number.isFinite(frameTimes[frame])) {
      offsets.push(now - frameTimes[frame] * 1000);
    }
  }
  if (!offsets.length) return null;
  offsets.sort((a, b) => a - b);
  return (offsets[(offsets.length - 1) >> 1] + offsets[offsets.length >> 1]) / 2;
}
function clipRange({ start, end }, offsetMs, startedAt, durationSec) {
  const at = t => Math.max(0, Math.min(durationSec, t + (offsetMs - startedAt) / 1000));
  return { from: at(start), to: at(end) };
}
const clipId = (matchId, highlightId, rand4) => `${matchId}_${highlightId}_${rand4}`;
function clipEntry({ id, file, thumb, match, highlight, player, duration, createdAt }) {
  return { id, kind: 'clip', file, thumb, title: highlight.label, map: match.map,
    round: (match.goals || []).filter(g => g.t < highlight.t).length + 1, score: highlight.stars * 25,
    duration, createdAt, matchDate: match.date, matchId: match.id, highlightId: highlight.id, player,
    weapons: [], tags: [highlight.kind] };
}

class ClipIndex {
  constructor(dataDir, trash) { this.file = path.join(dataDir, 'clips.json'); this.trash = trash; this.deleting = new Map(); }
  read() {
    let text;
    try { text = fs.readFileSync(this.file, 'utf8'); }
    catch (error) { if (error.code === 'ENOENT') return []; throw error; }
    const entries = JSON.parse(text);
    if (!Array.isArray(entries)) throw new Error('Invalid clip index');
    return entries;
  }
  list() { return this.read().filter(entry => typeof entry?.file === 'string' && fileExists(entry.file)); }
  add(entry) { writeJson(this.file, [...this.read(), entry]); }
  delete(id) {
    if (this.deleting.has(id)) return this.deleting.get(id);
    const task = this.trashEntry(id).finally(() => this.deleting.delete(id));
    this.deleting.set(id, task);
    return task;
  }
  async trashEntry(id) {
    const entry = this.read().find(e => e?.id === id);
    if (!entry) return true;
    for (const file of [entry.thumb, entry.file]) {
      if (typeof file === 'string' && path.isAbsolute(file) && fileExists(file)) await this.trash(file);
    }
    writeJson(this.file, this.read().filter(e => e?.id !== id));
    return true;
  }
}

class Clipper {
  constructor({ dataDir, videosDir, appData, appDir, settings, parserPath, resolveHighlight, window, update, trash, disabled,
    launcher = new GameLauncher(), epic = new EpicLauncher(), historyUpdate = () => {}, refreshBakkes = updateBakkes, wallNow = Date.now }) {
    Object.assign(this, { dataDir, videosDir, appData, appDir, settings, parserPath, resolveHighlight, window, update, disabled,
      launcher, epic, historyUpdate, refreshBakkes, wallNow });
    this.history = null;
    this.plugin = path.join(appDir, 'vendor', 'bakkes', 'DemoLabBridge.dll');
    this.index = new ClipIndex(dataDir, trash);
    this.job = null;
    this.watching = null;
    this.startup = null;
  }
  // Match History needs an authenticated Epic launch. Starting the registered executable
  // inside the job keeps Epic and its game on the same private desktop.
  async scanHistory() {
    if (this.disabled) throw new Error('Unavailable in this mode');
    if (this.history || this.job || this.watching || this.startup || isMontageRunning()) throw new Error('Octane Lab is busy with another job');
    const controller = new AbortController();
    const run = this.history = { controller, done: null };
    run.done = this.runHistory(controller.signal).then(result => {
      const { saved, skipped, failed } = result;
      this.historyUpdate({ state: 'done', step: 'Match History saved', saved, skipped, failed });
      return result;
    }).finally(() => { this.history = null; });
    return run.done;
  }
  cancelHistory() { this.history?.controller.abort(); }
  async runHistory(signal) {
    const c = this.settings.get().clips, { bakkesDir, bridge } = this.paths(c);
    const emit = (state, step, fields = {}) => this.historyUpdate({ state, step, ...fields });
    const helper = recorder.findHelper(this.appDir);
    let host, mute, restore;
    try {
      if (this.closing) await this.closing;
      signal.throwIfAborted();
      const app = this.epic.app(this.launcher.epicInstall());
      if (!app) throw new Error('Match History needs the Epic Games version of Rocket League.');
      const exe = this.epic.executable();
      if (!exe) throw new Error('Epic Games Launcher was not found.');
      const { bakkesExe } = await this.prepareHidden({ helper, bridge, bakkesDir, c, signal, emit, app });
      const pids = await this.epic.pids();
      signal.throwIfAborted();
      try {
        if (pids.length) {
          emit('running', 'Closing Epic Games Launcher temporarily');
          await this.epic.close(pids);
          signal.throwIfAborted();
        }
        if (c.muteGame) mute = await recorder.holdHelper(helper, ['mute-game', 'RocketLeague.exe']);
        if (await this.epic.running()) throw new Error('Epic reopened during setup. Download stopped to keep Rocket League hidden.');
        signal.throwIfAborted();
        restore = this.epic.prepare(app);
        const desktop = 'DemoLab-History-' + randomBytes(16).toString('hex');
        emit('running', 'Starting Epic and Rocket League on a hidden desktop');
        host = await recorder.holdHelper(helper, ['desktop', desktop, bakkesExe, exe, app.uri]);
        const checkStartup = this.watchStartup(host);
        await bridge.waitFor(status => {
          checkStartup();
          if (!pluginAlive(status, this.wallNow())) return false;
          if (status.desktop !== desktop) throw new Error('Match History connected to a different desktop');
          return true;
        }, { signal, timeoutMs: 180000, timeoutMessage: 'Hidden Match History did not start. Check Epic sign-in and BakkesMod compatibility.' });
        return await this.readHistory(bridge, desktop, signal, emit);
      } finally {
        // Attempt every cleanup in order, even if an earlier step fails.
        const failures = [];
        const cleanup = async (label, action) => {
          try { await action(); } catch (error) { failures.push(label + '. ' + error.message); }
        };
        await cleanup('Could not close the private desktop', () => host?.close());
        await cleanup('Could not clear the Epic build record', () => this.launcher.clearEpicBuild());
        await cleanup('Check Rocket League launch options before playing online', () => restore?.());
        await cleanup('Could not restore audio', () => mute?.close());
        if (pids.length) {
          emit('running', 'Restoring Epic Games Launcher');
          await cleanup('Could not reopen Epic Games Launcher', () => this.epic.reopen(exe, app));
        }
        if (failures.length) throw Object.assign(new Error(failures.join(' ')), { code: 'EPIC_RESTORE_FAILED' });
      }
    } catch (error) {
      const cancelled = signal.aborted && error.code !== 'EPIC_RESTORE_FAILED';
      emit(cancelled ? 'cancelled' : 'error', cancelled ? 'Scan cancelled' : 'Scan failed', { error: error.message, cleanup: error.code === 'EPIC_RESTORE_FAILED' });
      throw error;
    }
  }
  async readHistory(bridge, desktop, signal, emit) {
    const verify = status => {
      if (!pluginAlive(status, this.wallNow()) || status.desktop !== desktop)
        throw new Error('Lost the hidden Match History session');
    };
    // The game signs in to Psyonix a few seconds after the title screen; retry while Match History is not loaded yet.
    for (let attempt = 1; ; attempt++) {
      signal.throwIfAborted();
      emit('running', 'Reading Match History');
      verify(bridge.readStatus());
      const ack = await bridge.send('history', { desktop }, { signal });
      verify(ack);
      let history;
      for (;;) {
        await this.launcher.sleep(1000, undefined, { signal });
        signal.throwIfAborted();
        const status = bridge.readStatus();
        verify(status);
        history = status.history || {};
        if (history.state === 'saving') emit('running', `Saving replays (${history.done}/${history.total})`, { progress: history.total ? history.done / history.total : 0 });
        if (history.state === 'done' || history.state === 'error') break;
      }
      if (history.state === 'done') return history;
      if (attempt >= 4 || !/did not load|empty/.test(history.error || '')) throw new Error(history.error || 'Match History scan failed');
      await this.launcher.sleep(10000, undefined, { signal });
    }
  }
  paths(c) {
    const bakkesDir = path.resolve(c.bakkesDir || path.join(this.appData, 'bakkesmod', 'bakkesmod'));
    return { bakkesDir, outputDir: path.resolve(c.outputDir || defaultOutput(this.videosDir)),
      bridge: new Bridge(path.join(bakkesDir, 'data', 'demolab')) };
  }
  async status() {
    const c = this.settings.get().clips, { bakkesDir, outputDir, bridge } = this.paths(c);
    const { rlDir, command, bakkesExe } = this.launcher.discover(c);
    const helper = !this.disabled && recorder.findHelper(this.appDir);
    const [{ rlRunning = false, bakkesRunning = false }, playbackDevices] = await Promise.all([
      this.disabled ? {} : this.launcher.processes().catch(() => ({})),
      helper ? recorder.playbackDevices(helper) : []
    ]);
    const status = bridge.readStatus(), alive = pluginAlive(status, this.wallNow());
    const result = { ffmpeg: recorder.findFfmpeg(c.ffmpegPath, this.appDir), bakkesDir, bakkesFound: dirExists(bakkesDir),
      pluginBuilt: fileExists(this.plugin), pluginInstalled: this.pluginInstalled(bakkesDir),
      pluginAlive: alive, inReplay: alive && status.inReplay === true, recording: !!this.job, outputDir,
      rlDir, rlFound: !!command, rlRunning, bakkesExe, bakkesRunning, playbackDevices, busy: Boolean(this.busyReason()) };
    return { ...result, canAutoLaunch: canAutoLaunch(result) };
  }
  ensureEnabled() { if (this.disabled) throw new Error('Recording disabled in this mode'); }
  busyReason({ reuseStartup = false } = {}) {
    if (this.history) return 'Match History is being scanned';
    if (this.job) return 'A recording job is already running';
    if (this.watching) return 'A replay is already being opened';
    if (isMontageRunning()) return 'A montage is already running';
    if (this.startup && !reuseStartup) return 'Rocket League is already starting';
    return null;
  }
  ensureIdle(options) {
    const reason = this.busyReason(options);
    if (reason) throw new Error(reason);
  }
  async installPlugin() {
    this.ensureEnabled();
    const { bakkesDir } = this.paths(this.settings.get().clips);
    this.installPluginFiles(bakkesDir);
    const { gameRunning } = await this.launcher.processes().catch(() => ({ gameRunning: false }));
    if (gameRunning) await loadViaRcon(bakkesDir);
    return this.status();
  }
  pluginInstalled(bakkesDir) { return fileExists(path.join(bakkesDir, 'plugins', 'DemoLabBridge.dll')); }
  installPluginFiles(bakkesDir) {
    // A command left from an earlier session would run again as soon as the freshly loaded plugin polls.
    fs.rmSync(path.join(bakkesDir, 'data', 'demolab', 'command.json'), { force: true });
    if (!fileExists(this.plugin)) throw new Error('DemoLabBridge.dll has not been built');
    if (!dirExists(bakkesDir)) throw new Error('BakkesMod folder not found. Set its path in Settings.');
    const dest = path.join(bakkesDir, 'plugins'), cfgDir = path.join(bakkesDir, 'cfg'), cfg = path.join(cfgDir, 'plugins.cfg');
    fs.mkdirSync(dest, { recursive: true });
    fs.mkdirSync(cfgDir, { recursive: true });
    const text = fileExists(cfg) ? fs.readFileSync(cfg, 'utf8') : '', updated = insertPluginLoad(text);
    if (text !== updated) fs.appendFileSync(cfg, updated.slice(text.length));
    fs.copyFileSync(this.plugin, path.join(dest, 'DemoLabBridge.dll'));
  }
  async ensurePlugin(bridge, bakkesDir, c, signal, onStartup, startup) {
    signal.throwIfAborted();
    if (this.closing) { onStartup('Closing Rocket League'); await this.closing; }
    const alive = () => pluginAlive(bridge.readStatus(), this.wallNow());
    if (!startup) {
      if (alive()) return;
      const { rlRunning, gameRunning } = await this.launcher.processes(signal);
      signal.throwIfAborted();
      if (alive()) return;
      if (rlRunning && (!gameRunning || this.launcher.eacEnabled() !== false)) {
        throw new Error('Rocket League is running with anti-cheat. Close it, then press Record again: Octane Lab restarts it in BakkesMod mode.');
      }
      const { command, bakkesExe } = this.launcher.discover(c, { refresh: true });
      if (!bakkesExe) throw new Error('BakkesMod.exe not found');
      if (!rlRunning && !command) throw new Error('Rocket League not found. Set its folder in Settings.');
      startup = this.startup = { step: rlRunning ? restartStep : startupStep, report: null, promise: null };
      startup.promise = this.startGame(startup, alive, bakkesDir, bakkesExe, rlRunning ? null : command)
        .finally(() => { this.startup = null; this.launcher.clearEpicBuild(); });
      // Startup can still fail after every caller has cancelled.
      startup.promise.catch(() => {});
    }
    onStartup(startup.step);
    signal.throwIfAborted();
    startup.report = onStartup;
    let listener;
    const cancelled = new Promise((_, reject) => {
      listener = addAbortListener(signal, () => reject(signal.reason));
    });
    try {
      await Promise.race([startup.promise, cancelled]);
      signal.throwIfAborted();
    } finally {
      listener[Symbol.dispose]();
      if (startup.report === onStartup) startup.report = null;
    }
  }
  async startGame(startup, alive, bakkesDir, bakkesExe, command) {
    const report = (step, fields) => {
      startup.step = step;
      startup.report?.(step, fields);
    };
    await this.launcher.stopBakkes();
    if (command) {
      try {
        await this.refreshBakkes({
          bakkesDir, dataDir: this.dataDir, isGameRunning: async () => (await this.launcher.processes()).rlRunning,
          onUpdate: version => report(`Updating BakkesMod to ${version}…`)
        });
      } catch (error) {
        report(startupStep, { log: `Warning: BakkesMod update failed: ${error.message}` });
      }
      if (startup.step !== startupStep) report(startupStep);
    }
    this.installPluginFiles(bakkesDir);
    this.launcher.publishEpicBuild();
    await this.launcher.launchBakkes(bakkesExe);
    const launchGame = command && !(await this.launcher.processes()).rlRunning;
    if (launchGame) {
      if (command.args.includes('-windowed')) this.launcher.saveDisplay();
      await this.launcher.launch(command);
    }
    startup.startedAt = this.launcher.now();
    await this.launcher.waitForPlugin(alive, startup.startedAt, launchGame ? undefined : 60000);
  }
  async loadReplay(bridge, file, replayId, signal, reuse) {
    if (reuse && replayMatches(bridge.readStatus(), replayId)) return;
    const started = performance.now();
    for (const attemptEnd of [25000, 50000, 90000]) {
      signal.throwIfAborted();
      const seq = bridge.writeCommand('load', { path: file });
      try {
        await bridge.waitFor(s => {
          if (pluginAlive(s) && s.seq === seq && s.error) throw new Error(String(s.error));
          return replayMatches(s, replayId) && s.seq >= seq;
        }, { signal, timeoutMs: started + attemptEnd - performance.now(), timeoutMessage: replayTimeout });
        return;
      } catch (error) {
        if (error.message !== replayTimeout || attemptEnd === 90000) throw error;
      }
    }
  }
  async focus(bridge, replayId, player, c, signal) {
    const view = await bridge.send('view', { camera: c.camera || '', focus: player,
      hud: false, matchInfo: false, names: c.showNames, slomo: 1 }, { signal });
    // The plugin acknowledges the command before its focus fallback has finished.
    return bridge.waitFor(s => {
      if (!replayMatches(s, replayId) || s.seq !== view.seq) return false;
      if (s.error) throw new Error(String(s.error));
      return typeof s.focusName === 'string' && s.focusName.toUpperCase() === player.toUpperCase();
    }, { signal, timeoutMessage: `Timed out focusing ${player}` });
  }
  async viewAndSeek(bridge, replayId, frameTimes, item, c, signal) {
    const { highlight, player } = item;
    const frame = frameAt(frameTimes, highlight.start - c.preroll);
    if (frame >= frameTimes.length) throw new Error('Highlight is outside the replay');
    // Right after a load the replay viewer ignores SkipToFrame while it initializes: wait until frames advance.
    let first = null;
    await bridge.waitFor(s => {
      if (!replayMatches(s, replayId) || !Number.isInteger(s.frame)) return false;
      if (first === null) first = s.frame;
      return s.frame !== first;
    }, { signal, timeoutMs: 15000, timeoutMessage: 'Replay is not playing (paused, ended, or not visible)' }).catch(error => {
      if (signal?.aborted) throw error; // a paused replay can still seek: carry on and let the retries decide
    });
    // Playback continues after the jump, so accept a landing up to two seconds past the target, and resend
    // the seek when it was dropped.
    const fps = 30, landed = s => replayMatches(s, replayId) && Number.isInteger(s.frame) && s.frame >= frame - 5 && s.frame <= frame + 2 * fps;
    let last = null;
    for (let attempt = 1; attempt <= 4; attempt++) {
      await bridge.send('seek', { frame }, { signal });
      try {
        await bridge.waitFor(s => { last = s; return landed(s); }, { signal, timeoutMs: 4000, timeoutMessage: 'seek' });
        // A seek rebuilds the replay's actors and drops the camera to free cam, so the camera is set after landing.
        return await this.focus(bridge, replayId, player, c, signal);
      } catch (error) {
        if (signal?.aborted || error.message !== 'seek') throw error;
      }
    }
    throw new Error(`Timed out seeking to the highlight (frame ${frame}, replay at ${last?.frame ?? 'unknown'})`);
  }
  async watchInGame(matchId, highlightId) {
    this.ensureEnabled();
    this.ensureIdle({ reuseStartup: true });
    const startup = this.startup;
    const c = this.settings.get().clips, { bridge, bakkesDir } = this.paths(c);
    const item = this.resolveHighlight({ matchId, highlightId });
    const controller = new AbortController(), { signal } = controller;
    const owner = this.window();
    let starting = false;
    const emit = (state, step, progress, fields) => this.update(owner, { state, step, progress, ...fields });
    const done = (async () => {
      try {
        const { replayId, frameTimes } = await this.readFrames(item.file, signal);
        await this.ensurePlugin(bridge, bakkesDir, c, signal, (step, fields) => {
          starting = true;
          emit('running', step, 0, fields);
        }, startup);
        if (starting) emit('running', 'Loading replay', 0);
        await this.loadReplay(bridge, item.file, replayId, signal, true);
        await this.viewAndSeek(bridge, replayId, frameTimes, item, c, signal);
        if (starting) emit('done', 'Replay ready', 1);
        return true;
      } catch (error) {
        if (starting) {
          if (signal.aborted) emit('cancelled', 'Opening replay cancelled', 0);
          else emit('error', 'Replay failed to open', 0, { error: error.message });
        }
        throw error;
      }
    })();
    this.watching = { controller, done };
    try { return await done; } finally { this.watching = null; }
  }
  async readFrames(file, signal) {
    try { return await readReplayFrames(this.parserPath, file, signal); }
    catch (error) {
      signal.throwIfAborted();
      throw new Error(`Could not read replay frame timing: ${error.message}`);
    }
  }
  record(items, opts = {}) {
    this.ensureEnabled();
    this.ensureIdle({ reuseStartup: true });
    const startup = this.startup;
    if (!Array.isArray(items) || !items.length) throw new Error('Choose at least one highlight');
    const c = this.settings.validate({ clips: opts }).clips, { bridge, outputDir, bakkesDir } = this.paths(c);
    const ffmpeg = recorder.findFfmpeg(c.ffmpegPath, this.appDir);
    if (!ffmpeg) throw new Error('ffmpeg not found. Set its path in Settings.');
    const groups = new Map();
    for (const item of items) {
      const resolved = this.resolveHighlight(item, opts.who);
      if (!groups.has(resolved.match.id)) groups.set(resolved.match.id, []);
      groups.get(resolved.match.id).push(resolved);
    }
    fs.mkdirSync(outputDir, { recursive: true });
    recorder.checkDisk(outputDir);
    const controller = new AbortController();
    const job = this.job = { controller, done: null, window: this.window() };
    job.done = this.runJob(job, { bridge, bakkesDir, outputDir, ffmpeg, c, groups, count: items.length, startup });
    return { count: items.length };
  }
  cancelRecord() { (this.job || this.watching)?.controller.abort(); return true; }
  async stop() {
    const tasks = [this.job, this.watching, this.history].filter(Boolean);
    for (const { controller } of tasks) controller.abort();
    await Promise.allSettled(tasks.map(task => task.done));
    await this.closing;
  }
  async prepareHidden({ helper, bridge, bakkesDir, c, startup, signal, emit, app }) {
    if (!helper) throw new Error('Hidden desktop helper is missing. Build rl-helper before starting.');
    const checkIdle = async () => {
      const state = await this.launcher.processes(signal);
      if (startup || state.rlRunning || state.bakkesRunning || pluginAlive(bridge.readStatus(), this.wallNow()))
        throw new Error('Close Rocket League and BakkesMod before starting a hidden session.');
    };
    await checkIdle();
    const { command, bakkesExe, rlDir } = this.launcher.discover(c, { refresh: true });
    if (!command || !bakkesExe) throw new Error('Set the Rocket League and BakkesMod paths in Settings.');
    const install = this.launcher.epicInstall();
    const matchesEpic = install && path.resolve(install.dir).toLowerCase() === rlDir.toLowerCase();
    const epicBuild = app ? app.version : (matchesEpic ? install.version : undefined);
    emit('running', 'Preparing hidden desktop');
    try {
      await this.refreshBakkes({ bakkesDir, dataDir: this.dataDir, epicBuild,
        isGameRunning: async () => (await this.launcher.processes()).rlRunning,
        onUpdate: version => emit('running', 'Updating BakkesMod to ' + version) });
    } catch (error) {
      if (error.code === 'UNSUPPORTED_BUILD') throw error;
      emit('running', 'Preparing hidden desktop', { log: error.message });
    }
    await checkIdle();
    signal.throwIfAborted();
    this.installPluginFiles(bakkesDir);
    this.launcher.publishEpicBuild();
    return { command, bakkesExe };
  }
  async startIsolated({ helper, bridge, bakkesDir, c, startup, signal, emit, job, beforeLaunch }) {
    const { command, bakkesExe } = await this.prepareHidden({ helper, bridge, bakkesDir, c, startup, signal, emit });
    await beforeLaunch();
    signal.throwIfAborted();
    this.launcher.saveDisplay();
    const desktop = 'DemoLab-' + randomBytes(16).toString('hex');
    const host = await recorder.holdHelper(helper, ['desktop', desktop, bakkesExe, command.exe, ...command.args]);
    job.desktopHost = host;
    const checkStartup = this.watchStartup(host);
    emit('running', 'Waiting for hidden replay renderer');
    const status = await bridge.waitFor(s => {
      checkStartup();
      if (!pluginAlive(s, this.wallNow())) return false;
      if (s.video && s.video.desktop !== desktop) throw new Error('Replay renderer is on a different desktop');
      return s.video?.desktop === desktop;
    }, { signal, timeoutMs: 90000, timeoutMessage: 'Hidden renderer did not start. Check BakkesMod compatibility with your game version and the DemoLabBridge build.' });
    c.video = status.video;
    recorder.sourceInput(c, c.fps);
  }
  // The hidden desktop outlives a crashed game, so the game's process is watched too. It must be missing three times in
  // a row, because the launcher can hand over from one process to the next.
  watchStartup(host) {
    let problem = null, seen = false, missing = 0, next = 0;
    host.exited?.then(() => { problem = 'Hidden desktop closed during startup'; });
    return () => {
      if (problem) throw new Error(problem);
      if (this.launcher.now() < next) return;
      next = Infinity;
      this.launcher.processes().then(({ rlRunning }) => {
        seen ||= rlRunning;
        missing = seen && !rlRunning ? missing + 1 : 0;
        if (missing === 3) problem = 'Rocket League closed while it was starting. Start it once with BakkesMod to check that it works, then try again.';
      }, () => {}).finally(() => { next = this.launcher.now() + 1000; });
    };
  }
  async closeIsolated(host) {
    try {
      this.launcher.clearEpicBuild();
      if (!host) return;
      await host.close();
      await this.launcher.waitGameClosed(); // restoreDisplay skips a running game
    } catch (error) { console.warn(`Could not close the hidden game: ${error.message}`); }
  }
  async runJob(job, { bridge, bakkesDir, outputDir, ffmpeg, c, groups, count, startup }) {
    const { signal } = job.controller;
    let completed = 0, minimized = false, terminal;
    const isolated = c.capture === 'isolated';
    // Keep the playback mute and window ordering in place until game cleanup.
    const held = [];
    const hold = (helper, args) => recorder.holdHelper(helper, args).then(h => { held.push(h); }, error => console.warn(error.message));
    const emit = (state, step, fields) => this.update(job.window, { state, step, progress: completed / count, ...fields });
    try {
      await nextTurn(undefined, { signal });
      emit('running', 'Checking video encoder');
      // Screen capture records whatever is on screen; window capture records the game window even when covered.
      if (c.capture === 'screen' && job.window && !job.window.isDestroyed()) { job.window.minimize(); minimized = true; }
      const selected = await recorder.recordingEncoder(ffmpeg, c, signal);
      ffmpeg = selected.ffmpeg;
      let encoder = selected.encoder;
      const helper = recorder.findHelper(this.appDir);
      const audioWarning = error => emit('running', 'Recording highlights', { log: error.message });
      const muted = new Set();
      let gameMuter = false;
      const muteOutput = async device => {
        if (!helper || !c.gameAudio || !c.muteGame || gameMuter || muted.has(device)) return;
        try {
          held.push(await recorder.holdHelper(helper, ['mute', device]));
          muted.add(device);
        } catch (error) {
          audioWarning(new Error(`Could not mute playback output: ${error.message}`));
        }
      };
      const sound = c.gameAudio ? { helper, audioWarning, muteOutput: c.muteOutput ? null : muteOutput } : null;
      if (this.closing) await this.closing;
      signal.throwIfAborted();
      const beforeLaunch = async () => {
        if (c.muteOutput) await muteOutput(c.muteOutput);
        // Before the launch, so the game and BakkesMod never come up in front of the user's windows.
        if (helper && c.capture === 'window' && c.hideGame) await hold(helper, ['bury', 'RocketLeague.exe', 'BakkesMod.exe']);
        // Before the launch too: mutes the game's output the moment it first plays, so its intro never blares.
        if (helper && c.gameAudio && c.muteGame && !c.muteOutput) {
          try {
            held.push(await recorder.holdHelper(helper, ['mute-game', 'RocketLeague.exe']));
            gameMuter = true;
          } catch (error) {
            audioWarning(new Error(`Could not mute the game at startup: ${error.message}`));
          }
        }
        signal.throwIfAborted();
      };
      if (isolated) await this.startIsolated({ helper, bridge, bakkesDir, c, startup, signal, emit, job, beforeLaunch });
      else {
        await beforeLaunch();
        await this.ensurePlugin(bridge, bakkesDir, c, signal, (step, fields) => emit('running', step, fields), startup);
      }
      if (helper && c.gameAudio && c.muteGame && !c.muteOutput && !gameMuter) {
        const device = await recorder.gameDevice(helper).catch(() => null);
        signal.throwIfAborted();
        if (device) await muteOutput(device);
      }
      for (const group of groups.values()) {
        const { file } = group[0];
        emit('running', 'Loading replay');
        const { replayId, frameTimes } = await this.readFrames(file, signal);
        await this.loadReplay(bridge, file, replayId, signal, false);
        for (const item of group.sort((a, b) => a.highlight.t - b.highlight.t)) {
          recorder.checkDisk(outputDir);
          const capture = async () => {
            emit('running', `Seeking to ${item.highlight.label}`);
            const seekStatus = await this.viewAndSeek(bridge, replayId, frameTimes, item, c, signal);
            emit('running', `Recording ${item.highlight.label}`);
            await this.recordHighlight({ bridge, replayId, frameTimes, item, seekStatus, c, outputDir, ffmpeg, encoder, sound, signal,
              onEncode: () => emit('running', `Encoding ${item.highlight.label}`) });
          };
          try { await capture(); }
          catch (error) {
            // A graphics card encoder can pass the check and still fail on the real picture. FFmpeg names it in the error.
            if (signal.aborted || encoder === 'libx264' || !error.message.includes(encoder)) throw error;
            encoder = 'libx264';
            emit('running', 'Recording again without the graphics card encoder', { log: error.message });
            await capture();
          }
          completed++;
          emit('running', 'Clip saved', { log: item.highlight.label });
        }
      }
      terminal = ['done', 'Clips ready'];
    } catch (error) {
      terminal = signal.aborted ? ['cancelled', 'Recording cancelled'] : ['error', 'Recording failed', { error: error.message }];
    } finally {
      this.job = null;
      if (minimized && !job.window.isDestroyed()) { job.window.restore(); job.window.focus(); }
    }
    emit(...terminal);
    // Closed after the result is shown; a new job waits for it in ensurePlugin.
    const gameClosed = isolated ? this.closeIsolated(job.desktopHost) : c.closeGame ? this.launcher.closeGame().catch(() => {}) : Promise.resolve();
    this.closing = gameClosed.then(() => Promise.all([...held.map(h => h.close()),
      this.launcher.restoreDisplay().catch(error => console.warn(`Could not restore display settings: ${error.message}`))]))
      .finally(() => { this.closing = null; });
  }
  async recordHighlight({ bridge, replayId, frameTimes, item, seekStatus, c, outputDir, ffmpeg, encoder, sound, signal, onEncode }) {
    const { match, highlight, player } = item;
    let id, raw, file, thumb;
    do {
      id = clipId(match.id, highlight.id, randomBytes(2).toString('hex'));
      raw = path.join(outputDir, `${id}.mkv`);
      file = path.join(outputDir, `${id}.mp4`);
      thumb = path.join(outputDir, `${id}.jpg`);
    } while ([raw, file, thumb].some(fs.existsSync) || this.index.read().some(e => e?.id === id));
    const timeoutMs = ((highlight.end - highlight.start) * 3 + 15) * 1000;
    const samples = new Map();
    let lastFrame = seekStatus.frame, lastAdvance = performance.now(), capture, saved = false;
    let loopback;
    const wait = new AbortController();
    try {
      if (sound) {
        try {
          if (!sound.helper) throw new Error('Game sound capture helper is missing');
          const device = await recorder.gameDevice(sound.helper);
          signal.throwIfAborted();
          loopback = await recorder.startLoopback(sound.helper, device);
          signal.throwIfAborted();
          await sound.muteOutput?.(device);
        } catch (error) {
          signal.throwIfAborted();
          sound.audioWarning(error);
        }
      }
      signal.throwIfAborted();
      capture = recorder.startCapture(ffmpeg, encoder, c, raw, { signal, maxSeconds: timeoutMs / 1000 + 5, loopback });
      await Promise.race([
        bridge.waitFor(status => {
          if (c.capture === 'isolated' && status && status.video?.desktop !== c.video.desktop)
            throw new Error('Lost the hidden replay renderer');
          if (pluginAlive(status) && !replayMatches(status, replayId)) throw new Error('Replay paused or not visible');
          if (replayMatches(status, replayId) && Number.isInteger(status.frame) && Number.isFinite(frameTimes[status.frame])) {
            samples.set(status.now, status);
            if (status.frame > lastFrame) { lastFrame = status.frame; lastAdvance = performance.now(); }
            if (frameTimes[status.frame] >= Math.min(highlight.end + 0.5, frameTimes.at(-1)) || status.frame >= frameTimes.length - 1) return true;
          }
          if (performance.now() - lastAdvance >= 5000) throw new Error('Replay paused or not visible');
          return false;
        }, { signal: AbortSignal.any([signal, wait.signal]), timeoutMs, timeoutMessage: 'Timed out recording the highlight' }),
        capture.done.then(error => { throw new Error(`Screen capture failed: ${error || 'ffmpeg stopped early'}`); })
      ]);
      const { startedAt, durationSec } = await capture.stop();
      const offset = offsetFromSamples(samples.values(), frameTimes);
      if (offset === null) throw new Error('No replay timing samples were recorded');
      const range = clipRange(highlight, offset, startedAt, durationSec), duration = range.to - range.from;
      if (duration <= 0) throw new Error('The highlight is outside the recorded video');
      onEncode();
      await recorder.exportClip(ffmpeg, encoder, raw, range, { file, thumb }, signal, { normalizeAudio: Boolean(loopback) });
      signal.throwIfAborted();
      if (!c.keepRaw) fs.rmSync(raw, { force: true });
      this.index.add(clipEntry({ id, file, thumb, match, highlight, player, duration, createdAt: new Date().toISOString() }));
      saved = true;
    } finally {
      wait.abort();
      if (capture) { capture.kill(); await capture.done; }
      else loopback?.close();
      if (!saved) for (const partial of [raw, file, thumb]) fs.rmSync(partial, { force: true });
    }
  }
}

module.exports = { Clipper, ClipIndex, frameAt, offsetFromSamples, clipRange, clipId, clipEntry };
