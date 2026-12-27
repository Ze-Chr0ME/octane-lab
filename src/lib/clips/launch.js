'use strict';
const fs = require('node:fs');
const path = require('node:path').win32;
const { execFile, spawn } = require('node:child_process');
const { once } = require('node:events');
const { setTimeout: delay } = require('node:timers/promises');
const { performance } = require('node:perf_hooks');
const { documentsDir } = require('../paths');

const startupTimeout = 180000;
const handoffGrace = 30000;
const pluginTimeoutMessage = 'Rocket League started but the Octane Lab plugin did not answer. Check that BakkesMod injected (its window shows the status).';

function parseEpicManifest(text) {
  try {
    const item = JSON.parse(text.replace(/^\uFEFF/, ''));
    if (item?.AppName === 'Sugar' && typeof item.InstallLocation === 'string' && item.InstallLocation) return item.InstallLocation;
  } catch {}
  return null;
}

function parseSteamLibraries(text, { requireRocketLeague = true } = {}) {
  const tokens = Array.from(text.matchAll(/"(?:\\.|[^"\\])*"|[{}]|\/\/[^\r\n]*/g), ([token]) => token)
    .filter(token => !token.startsWith('//'));
  const root = new Map(), blocks = [root];
  const unquote = token => token.slice(1, -1).replace(/\\(["\\])/g, '$1');
  for (let i = 0; i < tokens.length; i++) {
    const key = tokens[i], block = blocks.at(-1);
    if (key === '}' && blocks.length > 1) { blocks.pop(); continue; }
    if (!key.startsWith('"')) return [];
    const value = tokens[++i];
    if (value === '{') {
      const child = new Map();
      block.set(unquote(key), child);
      blocks.push(child);
    } else if (value?.startsWith('"')) block.set(unquote(key), unquote(value));
    else return [];
  }
  const folders = root.get('libraryfolders');
  if (blocks.length !== 1 || !(folders instanceof Map)) return [];
  return [...folders.values()].filter(folder => folder instanceof Map && typeof folder.get('path') === 'string' &&
    (!requireRocketLeague || (folder.get('apps') instanceof Map && folder.get('apps').has('252950')))).map(folder => folder.get('path'));
}

// `extra` = window arguments for background capture (see windowArgs).
// Background capture records the game window itself, so the game runs in a window of the clip size; the
// screen mode keeps the user's own display settings.
const windowArgs = (capture, resolution) => {
  const [w, h] = String(resolution).split('x').map(Number);
  return capture === 'screen' || !(w > 0 && h > 0) ? [] : ['-windowed', `-ResX=${w}`, `-ResY=${h}`];
};
function chooseLaunchCommand(rlDir, fileExists, store, extra = []) {
  if (!rlDir) return null;
  const cwd = path.join(rlDir, 'Binaries', 'Win64');
  const launcher = path.join(cwd, 'Launcher.exe'), game = path.join(cwd, 'RocketLeague.exe');
  if (fileExists(launcher)) {
    const args = ['-noeac'];
    if (store !== 'steam') args.push('-EpicPortal', '-epicapp=Sugar', '-epicenv=Prod');
    return { exe: launcher, args: [...args, ...extra], cwd };
  }
  if (fileExists(game)) return { exe: game, args: ['-offline', ...extra], cwd };
  return null;
}

function parseLaunchEac(text) {
  let enabled = null;
  for (const [, state] of text.matchAll(/EAC: bAntiCheatEnabled=\((True|False)\)/g)) enabled = state === 'True';
  return enabled;
}

function parseTasklist(text) {
  const names = new Set([...text.replace(/^\uFEFF/, '').matchAll(/^"([^"]+)",/gm)].map(([, name]) => name.toLowerCase()));
  const gameRunning = names.has('rocketleague.exe');
  return { gameRunning, rlRunning: gameRunning || names.has('rocketleague_eac.exe'),
    bakkesRunning: names.has('bakkesmod.exe'), launcherRunning: names.has('launcher.exe') };
}

const canAutoLaunch = ({ ffmpeg, bakkesFound, pluginBuilt, rlFound, bakkesExe, bakkesRunning, rlRunning, busy }) =>
  Boolean(ffmpeg && bakkesFound && pluginBuilt && rlFound && (bakkesExe || bakkesRunning) && !rlRunning && !busy);

// Display keys that `-windowed -ResX -ResY` overwrites in TASystemSettings.ini; the game saves the launch values as
// the user's own, so DemoLab puts these back once its game session is over.
const displayKeys = ['ResX', 'ResY', 'Fullscreen', 'Borderless'];
function systemSettingsRange(text) {
  const start = text.search(/^\[SystemSettings\]\s*$/m);
  if (start < 0) return null;
  const rest = text.slice(start + 1).search(/^\[/m);
  return [start, rest < 0 ? text.length : start + 1 + rest];
}
function readDisplay(text) {
  const range = systemSettingsRange(text), values = {};
  if (!range) return null;
  const section = text.slice(...range);
  for (const key of displayKeys) {
    const match = section.match(new RegExp(`^${key}=([^\r\n]*)`, 'm'));
    if (match) values[key] = match[1];
  }
  return Object.keys(values).length ? values : null;
}
function writeDisplay(text, values) {
  const range = systemSettingsRange(text);
  if (!range) return text;
  let section = text.slice(...range);
  for (const [key, value] of Object.entries(values)) {
    if (!displayKeys.includes(key) || typeof value !== 'string' || /[\r\n]/.test(value)) continue;
    section = section.replace(new RegExp(`^${key}=[^\r\n]*`, 'm'), () => `${key}=${value}`);
  }
  return text.slice(0, range[0]) + section + text.slice(range[1]);
}

class GameLauncher {
  constructor({ files = fs, env = process.env, exec = execFile, start = spawn, now = () => performance.now(), sleep = delay,
    documents = () => documentsDir({ env }) } = {}) {
    Object.assign(this, { files, env, exec, start, now, sleep, documents });
    this.cache = null;
  }
  fileExists(file) {
    try { return this.files.statSync(file).isFile(); } catch { return false; }
  }
  read(file) {
    try { return this.files.readFileSync(file, 'utf8'); } catch { return ''; }
  }
  epicInstall() {
    // Epic Launcher v2 keeps successive install records in an append-only journal.
    if (this.env.LOCALAPPDATA) {
      const journal = this.read(path.join(this.env.LOCALAPPDATA, 'com.epicgames.eglv2', 'installations.jsonl'));
      for (const line of journal.split(/\r?\n/).reverse()) {
        try {
          const item = JSON.parse(line);
          if (item.artifactId !== 'Sugar') continue;
          if (item.complete && typeof item.dir === 'string' && path.isAbsolute(item.dir)) return item;
          break;
        } catch { /* An incomplete last line can occur while Epic writes. */ }
      }
    }
  }
  // BakkesMod looks for the Epic build in launcher v1 manifests, then in Legendary's installed.json. Launcher v2 writes
  // neither, so BakkesMod treats every build as unsupported. While it starts, the second file holds the installed build
  // and BakkesMod compares it with its own list. A real Legendary install is left alone.
  epicBuildFile() { return path.join(this.env.USERPROFILE, '.config', 'legendary', 'installed.json'); }
  publishEpicBuild() {
    const install = this.epicInstall();
    if (!install?.version || !this.env.USERPROFILE) return;
    this.clearEpicBuild();
    const file = this.epicBuildFile();
    if (this.fileExists(file)) return;
    this.files.mkdirSync(path.dirname(file), { recursive: true });
    this.files.writeFileSync(file, JSON.stringify({ Sugar: { app_name: 'Sugar', title: 'Rocket League', version: install.version,
      install_path: install.dir, demolab: true } }));
  }
  clearEpicBuild() {
    if (!this.env.USERPROFILE) return;
    const file = this.epicBuildFile();
    try { if (JSON.parse(this.read(file)).Sugar?.demolab !== true) return; } catch { return; }
    try {
      this.files.unlinkSync(file);
      this.files.rmdirSync(path.dirname(file)); // fails when the folder holds anything else
    } catch {}
  }
  *epicDirs() {
    const install = this.epicInstall();
    if (install) yield path.resolve(install.dir);
    const manifests = path.join(this.env.ProgramData || 'C:\\ProgramData', 'Epic', 'EpicGamesLauncher', 'Data', 'Manifests');
    let names = [];
    try { names = this.files.readdirSync(manifests); } catch {}
    for (const name of names.filter(name => /\.item$/i.test(name))) {
      const dir = parseEpicManifest(this.read(path.join(manifests, name)));
      if (dir) yield path.resolve(dir);
    }
  }
  *steamLibraryFiles() {
    for (const root of this.programFiles()) {
      yield this.read(path.join(root, 'Steam', 'steamapps', 'libraryfolders.vdf'));
    }
  }
  *gameDirs(rlDir, epic, steam) {
    if (rlDir) yield path.resolve(rlDir);
    yield* epic;
    for (const text of steam) {
      for (const library of parseSteamLibraries(text).filter(Boolean)) {
        yield path.resolve(library, 'steamapps', 'common', 'rocketleague');
      }
    }
  }
  detectStore(dir, epic, steam) {
    const marker = path.join(dir, '.egstore');
    const normalized = dir.toLowerCase();
    if (this.files.existsSync?.(marker) || epic.some(candidate => candidate.toLowerCase() === normalized)) return 'epic';
    if (this.fileExists(path.join(dir, 'Binaries', 'Win64', 'steam_api64.dll'))) return 'steam';
    for (const text of steam) {
      for (const library of parseSteamLibraries(text, { requireRocketLeague: false }).filter(Boolean)) {
        const relative = path.relative(path.resolve(library).toLowerCase(), normalized);
        if (relative && relative !== '..' && !relative.startsWith('..\\') && !path.isAbsolute(relative)) return 'steam';
      }
    }
    return 'epic';
  }
  programFiles() {
    return [this.env.ProgramW6432 || this.env.ProgramFiles || 'C:\\Program Files',
      this.env['ProgramFiles(x86)'] || 'C:\\Program Files (x86)'];
  }
  discover({ rlDir = '', bakkesExe = '', capture = 'screen', resolution = '' } = {}, { refresh = false } = {}) {
    const now = this.now(), cached = this.cache, extra = windowArgs(capture, resolution), key = extra.join(' ');
    if (!refresh && cached && cached.rlDir === rlDir && cached.bakkesExe === bakkesExe && cached.key === key && now < cached.until) return cached.result;
    const result = { rlDir: null, command: null, bakkesExe: null };
    const epic = [...this.epicDirs()], steam = [...this.steamLibraryFiles()];
    for (const dir of this.gameDirs(rlDir, epic, steam)) {
      const command = chooseLaunchCommand(dir, file => this.fileExists(file), this.detectStore(dir, epic, steam), extra);
      if (command) { result.rlDir = dir; result.command = command; break; }
    }
    result.bakkesExe = [bakkesExe, ...this.programFiles().map(root => path.join(root, 'BakkesMod', 'BakkesMod.exe'))]
      .filter(Boolean).map(file => path.resolve(file)).find(file => this.fileExists(file)) || null;
    this.cache = { rlDir, bakkesExe, key, until: now + 30000, result };
    return result;
  }
  displayFiles() {
    const config = path.join(this.documents(), 'My Games', 'Rocket League', 'TAGame', 'Config');
    return { ini: path.join(config, 'TASystemSettings.ini'), backup: path.join(config, 'TASystemSettings.demolab-display.json') };
  }
  // Called before a windowed launch. A backup left by an unfinished session already holds the user's values.
  saveDisplay() {
    const { ini, backup } = this.displayFiles();
    if (this.fileExists(backup)) return;
    const values = readDisplay(this.read(ini));
    if (values) this.files.writeFileSync(backup, JSON.stringify(values));
  }
  // Puts the user's display settings back once the game is closed; a running game would overwrite them on exit.
  async restoreDisplay() {
    const { ini, backup } = this.displayFiles();
    if (!this.fileExists(backup) || (await this.processes()).rlRunning) return false;
    let values;
    try { values = JSON.parse(this.read(backup)); } catch { values = null; }
    const text = this.read(ini);
    if (values && typeof values === 'object' && text) {
      const next = writeDisplay(text, values);
      if (next !== text) this.files.writeFileSync(ini, next);
    }
    this.files.unlinkSync(backup);
    return true;
  }
  eacEnabled() {
    return parseLaunchEac(this.read(path.join(this.documents(), 'My Games', 'Rocket League', 'TAGame', 'Logs', 'Launch.log')));
  }
  async stopBakkes() {
    try {
      await new Promise((resolve, reject) => this.exec('taskkill', ['/IM', 'BakkesMod.exe', '/F'],
        { windowsHide: true, timeout: 5000 }, error => error ? reject(error) : resolve()));
    } catch (error) {
      // taskkill also fails when the injector has already exited.
      if ((await this.processes()).bakkesRunning) throw error;
    }
  }
  // Force-closes the game once a recording job is over: it only ever shows a replay offline, so nothing is
  // lost, and a polite WM_CLOSE took over 10 s. Waits up to 5 s for the process to go.
  async closeGame() {
    if (!(await this.processes()).gameRunning) return false;
    await new Promise(resolve => this.exec('taskkill', ['/IM', 'RocketLeague.exe', '/F'], { windowsHide: true, timeout: 5000 }, () => resolve()));
    for (let waited = 0; waited < 5000 && (await this.processes()).gameRunning; waited += 250) await this.sleep(250);
    return true;
  }
  // A terminated game can take several seconds to disappear while Windows frees its memory.
  async waitGameClosed(timeout = 15000) {
    for (let waited = 0; waited < timeout && (await this.processes()).rlRunning; waited += 250) await this.sleep(250);
  }
  processes(signal) {
    signal?.throwIfAborted();
    return new Promise((resolve, reject) => this.exec('tasklist', ['/FO', 'CSV', '/NH'],
      { windowsHide: true, timeout: 3000, signal }, (error, stdout) => {
        if (error) reject(error);
        else resolve(parseTasklist(stdout));
      }));
  }
  async launch({ exe, args, cwd }) {
    const child = this.start(exe, args, { cwd, detached: true, stdio: 'ignore', windowsHide: false });
    child.unref();
    await once(child, 'spawn');
  }
  async launchBakkes(exe) {
    try {
      await this.launch({ exe, args: [], cwd: path.dirname(exe) });
    } catch (error) {
      if (['EACCES', 'EPERM', 'EINVAL'].includes(error.code)) {
        throw new Error('BakkesMod needs to run as administrator: start BakkesMod yourself once, then press Record again.');
      }
      throw error;
    }
  }
  async waitForPlugin(isAlive, startedAt, timeout = startupTimeout) {
    const deadline = startedAt + timeout;
    const signal = AbortSignal.timeout(Math.max(0, Math.ceil(deadline - this.now())));
    let gameSeen = false, launcherSeen = false;
    try {
      while (this.now() < deadline) {
        if (isAlive()) return;
        const { rlRunning, launcherRunning } = await this.processes(signal);
        const now = this.now();
        if (now >= deadline) break;
        if (isAlive()) return;
        launcherSeen ||= launcherRunning;
        if (!rlRunning && (gameSeen || (!launcherSeen && now - startedAt >= handoffGrace))) {
          throw new Error('Rocket League closed during startup');
        }
        gameSeen ||= rlRunning;
        await this.sleep(Math.min(1000, deadline - now), undefined, { signal });
      }
    } catch (error) {
      if (!signal.aborted) throw error;
    }
    throw new Error(pluginTimeoutMessage);
  }
}

module.exports = { windowArgs, readDisplay, writeDisplay, GameLauncher, parseEpicManifest, parseSteamLibraries, chooseLaunchCommand, parseLaunchEac, parseTasklist, canAutoLaunch };
