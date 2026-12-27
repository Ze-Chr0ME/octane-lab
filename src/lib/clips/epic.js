'use strict';
// Starts Rocket League through the Epic launcher with anti-cheat off, so the game is logged in (Epic hands it a
// one-time login code) and the BakkesMod plugin can still load: Match History downloads need both.
// Epic v2 uses game-settings.json. Older launchers store arguments in GameUserSettings.ini.
//   <namespace>:<catalogItemId>:Sugar_AdditionalCommandsEnabled=True
//   <namespace>:<catalogItemId>:Sugar_AdditionalCommands=-noeac
// Epic reads that file at startup and writes it back on exit, so it is only edited while Epic is closed.
const fs = require('fs');
const path = require('path');
const { once } = require('node:events');
const { setTimeout: delay } = require('node:timers/promises');
const { execFile, execFileSync, spawn } = require('child_process');

const ARG = '-noeac';

function epicIniPath(env = process.env) {
  return path.join(env.LOCALAPPDATA || '', 'EpicGamesLauncher', 'Saved', 'Config', 'WindowsEditor', 'GameUserSettings.ini');
}

// { key: 'ns:id:Sugar', uri } from Epic's install manifests, or null.
function findEpicApp({ env = process.env, files = fs, install } = {}) {
  if (install?.artifactId === 'Sugar' && install.namespace && install.itemId) {
    const key = [install.namespace, install.itemId, install.artifactId].join(':');
    return { key, version: install.version, v2: true,
      uri: `com.epicgames.launcher://apps/${encodeURIComponent(key)}?action=launch&silent=true` };
  }
  const dir = path.join(env.ProgramData || 'C:\\ProgramData', 'Epic', 'EpicGamesLauncher', 'Data', 'Manifests');
  let names = [];
  try { names = files.readdirSync(dir); } catch {}
  for (const name of names.filter(n => /\.item$/i.test(n))) {
    try {
      const item = JSON.parse(files.readFileSync(path.join(dir, name), 'utf8').replace(/^\uFEFF/, ''));
      if (item?.AppName !== 'Sugar' || !item.CatalogNamespace || !item.CatalogItemId) continue;
      const key = `${item.CatalogNamespace}:${item.CatalogItemId}:${item.AppName}`;
      return { key, uri: `com.epicgames.launcher://apps/${encodeURIComponent(key)}?action=launch&silent=true` };
    } catch {}
  }
  return null;
}

// Adds or removes -noeac in the game's launch arguments, keeping any other arguments the user set.
function setNoEac(text, key, on) {
  const eol = text.includes('\r\n') ? '\r\n' : '\n';
  const lines = text.split(/\r?\n/);
  const find = suffix => lines.findIndex(l => l.startsWith(`${key}_${suffix}=`));
  let args = find('AdditionalCommands') >= 0 ? lines[find('AdditionalCommands')].slice(`${key}_AdditionalCommands=`.length) : '';
  const tokens = args.split(/\s+/).filter(t => t && t.toLowerCase() !== ARG);
  if (on) tokens.push(ARG);
  args = tokens.join(' ');
  const values = { AdditionalCommandsEnabled: args ? 'True' : 'False', AdditionalCommands: args };
  for (const [suffix, value] of Object.entries(values)) {
    const at = find(suffix);
    if (at >= 0) { lines[at] = `${key}_${suffix}=${value}`; continue; }
    if (!on) continue;
    // Next to the game's other per-account settings, else at the end of the first _Settings section.
    let insert = lines.findIndex(l => l.startsWith(`${key}_`));
    if (insert < 0) {
      const section = lines.findIndex(l => /^\[[^\]]*_Settings\]$/.test(l));
      if (section < 0) throw new Error('Epic settings section not found');
      insert = section;
      while (insert + 1 < lines.length && lines[insert + 1] && !lines[insert + 1].startsWith('[')) insert++;
    }
    lines.splice(insert + 1, 0, `${key}_${suffix}=${value}`);
  }
  return lines.join(eol);
}

// Use the executable directly. Shell activation could hand the URI to a launcher on the input desktop.
class EpicLauncher {
  constructor({ env = process.env, files = fs, exec = execFile, query = execFileSync, start = spawn, sleep = delay } = {}) {
    Object.assign(this, { env, files, exec, query, start, sleep });
  }
  app(install) { return findEpicApp({ env: this.env, files: this.files, install }); }
  executable() {
    const roots = [this.env.ProgramFiles, this.env['ProgramFiles(x86)']].filter(Boolean);
    const candidates = roots.map(root => path.join(root, 'Epic Games', 'Launcher', 'Portal', 'Binaries', 'Win64', 'EpicGamesLauncher.exe'));
    if (this.env.LOCALAPPDATA) candidates.unshift(path.join(this.env.LOCALAPPDATA, 'Epic Games', 'Launcher', 'EpicGamesLauncher.exe'));
    try {
      const result = this.query('reg.exe', ['query', 'HKCR\\com.epicgames.launcher\\shell\\open\\command', '/ve'],
        { encoding: 'utf8', windowsHide: true, timeout: 3000 });
      const match = result.match(/REG_SZ\s+"([^"]+\\EpicGamesLauncher\.exe)"/i);
      if (match) candidates.unshift(match[1]);
    } catch {}
    return candidates.find(file => {
      try { return path.isAbsolute(file) && this.files.statSync(file).isFile(); } catch { return false; }
    });
  }
  // Match only the launcher in DemoLab's Windows session, never its games or other users.
  pids() {
    return new Promise((resolve, reject) => this.exec('tasklist', ['/FO', 'CSV', '/NH'],
      { windowsHide: true, timeout: 5000, maxBuffer: 4 * 1024 * 1024 }, (error, stdout) => {
        if (error) return reject(new Error('Could not check Epic Games Launcher processes.'));
        const rows = [...stdout.matchAll(/^"([^"]+)","(\d+)","[^"]*","(\d+)"/gm)];
        const session = rows.find(row => Number(row[2]) === process.pid)?.[3];
        if (!session) return reject(new Error('Could not identify the current Windows session.'));
        resolve(rows.filter(row => row[3] === session && /^EpicGamesLauncher\.exe$/i.test(row[1])).map(row => row[2]));
      }));
  }
  async running() { return (await this.pids()).length > 0; }
  async close(pids) {
    // With minimize-to-tray enabled Epic can remain alive after a normal close.
    // Retry only those original PIDs, checking the executable name again at termination.
    for (const force of [false, true]) {
      await Promise.all(pids.map(pid => new Promise(resolve => this.exec('taskkill',
        ['/PID', pid, '/FI', 'IMAGENAME eq EpicGamesLauncher.exe', ...(force ? ['/F'] : [])],
        { windowsHide: true, timeout: 5000 }, () => resolve()))));
      for (let i = 0; i < 10; i++) {
        const active = await this.pids();
        pids = pids.filter(pid => active.includes(pid));
        if (!pids.length) return;
        await this.sleep(400);
      }
    }
    if ((await this.pids()).some(pid => pids.includes(pid))) throw new Error('Epic Games Launcher could not be closed.');
  }
  async reopen(exe, app) {
    if (await this.running()) return;
    const child = this.start(exe, [app.v2 ? '-autostart' : '-silent'],
      { detached: true, stdio: 'ignore', windowsHide: true });
    await once(child, 'spawn');
    child.unref();
  }
  // Apply the scan option only while Epic is closed. Keep any unrelated changes made during sign-in.
  prepare(app) {
    const file = app.v2 ? path.join(this.env.LOCALAPPDATA, 'com.epicgames.eglv2', 'settings', 'game-settings.json')
      : epicIniPath(this.env);
    const read = () => this.files.readFileSync(file, 'utf8');
    const write = text => {
      const temp = file + '.demolab-' + require('node:crypto').randomUUID();
      try { this.files.writeFileSync(temp, text); this.files.renameSync(temp, file); }
      finally { this.files.rmSync(temp, { force: true }); }
    };
    const original = read(), key = app.key;
    let prepared, restore;
    if (app.v2) {
      const settings = JSON.parse(original);
      if (!settings.games || Array.isArray(settings.games) || typeof settings.games !== 'object')
        throw new Error('Unrecognized Epic game settings. Download cancelled.');
      const previous = settings.games[key];
      const args = previous?.additionalCommandsEnabled ? previous.additionalCommands || '' : '';
      settings.games[key] = { ...previous, additionalCommandsEnabled: true,
        additionalCommands: /(?:^|\s)-noeac(?:\s|$)/i.test(args) ? args : (args + ' ' + ARG).trim() };
      prepared = JSON.stringify(settings, null, 2);
      restore = current => {
        const updated = JSON.parse(current);
        const game = updated.games[key] || {};
        for (const field of ['additionalCommandsEnabled', 'additionalCommands']) {
          if (previous && Object.hasOwn(previous, field)) game[field] = previous[field];
          else delete game[field];
        }
        if (!previous && !Object.keys(game).length) delete updated.games[key];
        else updated.games[key] = game;
        return JSON.stringify(updated, null, 2);
      };
    } else {
      prepared = setNoEac(original, key, true);
      const isOption = line => ['AdditionalCommandsEnabled', 'AdditionalCommands'].some(s => line.startsWith(key + '_' + s + '='));
      restore = current => {
        const lines = current.split(/\r?\n/), at = lines.findIndex(isOption);
        const kept = lines.filter(line => !isOption(line));
        kept.splice(at < 0 ? kept.length : at, 0, ...original.split(/\r?\n/).filter(isOption));
        return kept.join(current.includes('\r\n') ? '\r\n' : '\n');
      };
    }
    if (prepared !== original) write(prepared);
    return () => {
      const current = read();
      const next = current === prepared ? original : restore(current);
      if (next !== current) write(next);
    };
  }
}

module.exports = { EpicLauncher, findEpicApp, setNoEac, epicIniPath };
