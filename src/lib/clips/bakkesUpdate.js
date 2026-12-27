'use strict';
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { execFile } = require('node:child_process');

function parseVersion(value) {
  const version = String(value ?? '').trim();
  if (!/^\d+$/.test(version)) throw new Error('Invalid BakkesMod version');
  return version;
}

const updateUrl = version => `https://updater.bakkesmod.com/updater/${parseVersion(version)}`;

function parseUpdate(response) {
  if (response?.update_required === false) return null;
  if (response?.update_required !== true) throw new Error('Invalid BakkesMod update response');
  const info = response.update_info;
  const version = parseVersion(info?.trainer_version);
  const url = new URL(info.github_download_url || info.download_url);
  if (url.protocol !== 'https:') throw new Error('Invalid BakkesMod download URL');
  return { version, url: url.href };
}

function shouldCopyUpdateFile(relative, exists) {
  const normalized = relative.replaceAll('\\', '/').toLowerCase();
  const first = normalized.split('/')[0];
  return normalized !== 'bakkesmod.log' && !(exists && (first === 'cfg' || first === 'data'));
}

function* archiveFiles(files, dir, relative = '') {
  for (const entry of files.readdirSync(path.join(dir, relative), { withFileTypes: true })) {
    const name = path.join(relative, entry.name);
    if (entry.isDirectory()) yield* archiveFiles(files, dir, name);
    else if (entry.isFile()) yield name;
  }
}

function isInside(dir, target) {
  const relative = path.relative(dir, target);
  return relative !== '' && relative !== '..' && !relative.startsWith(`..${path.sep}`) && !path.isAbsolute(relative);
}

function checkDestination(files, bakkesDir, relative, warn) {
  const dest = path.resolve(bakkesDir, relative);
  let component = bakkesDir;
  if (isInside(bakkesDir, dest)) {
    for (const segment of path.relative(bakkesDir, dest).split(path.sep)) {
      component = path.join(component, segment);
      let stat;
      try { stat = files.lstatSync(component); } catch (error) {
        if (error.code === 'ENOENT') return { dest, exists: false };
        throw error;
      }
      if (stat.isSymbolicLink()) break;
      const real = files.realpathSync(component);
      if (real !== component || !isInside(bakkesDir, real)) break;
      if (component === dest) return { dest: real, exists: true };
    }
  }
  warn(`Warning: skipping BakkesMod update file ${relative} because its destination path is redirected or outside BakkesMod`);
  return null;
}

function applyUpdate(files, extracted, bakkesDir, version, warn) {
  const stage = files.mkdtempSync(path.join(bakkesDir, '.demolab-update-'));
  const stagedFile = path.join(stage, 'incoming');
  const applied = [];
  try {
    for (const relative of archiveFiles(files, extracted)) {
      const target = checkDestination(files, bakkesDir, relative, warn);
      if (!target || !shouldCopyUpdateFile(relative, target.exists)) continue;
      files.mkdirSync(path.dirname(target.dest), { recursive: true });
      files.copyFileSync(path.join(extracted, relative), stagedFile);
      const checked = checkDestination(files, bakkesDir, relative, warn);
      if (!checked || !shouldCopyUpdateFile(relative, checked.exists)) continue;
      const { dest, exists } = checked;
      const backup = exists ? path.join(stage, String(applied.length)) : null;
      if (backup) files.copyFileSync(dest, backup);
      files.renameSync(stagedFile, dest);
      applied.push({ dest, backup });
    }
    if (parseVersion(files.readFileSync(path.join(bakkesDir, 'version.txt'), 'utf8')) !== version) {
      throw new Error(`BakkesMod version did not update to ${version}`);
    }
  } catch (error) {
    const rollbackErrors = [];
    for (const { dest, backup } of applied.reverse()) {
      try {
        if (backup) files.renameSync(backup, dest);
        else files.rmSync(dest);
      } catch (rollbackError) {
        rollbackErrors.push(rollbackError.message);
      }
    }
    if (rollbackErrors.length) throw new Error(`${error.message}. Rollback failed: ${rollbackErrors.join(', ')}`);
    throw error;
  } finally {
    files.rmSync(stage, { recursive: true, force: true });
  }
}

async function updateBakkes({ bakkesDir, dataDir, isGameRunning, onUpdate, epicBuild },
  { files = fs, fetch = globalThis.fetch, exec = execFile, now = Date.now, tempDir = os.tmpdir(), warn = console.warn } = {}) {
  if (await isGameRunning()) return;
  const version = parseVersion(files.readFileSync(path.join(bakkesDir, 'version.txt'), 'utf8'));
  async function get(url, timeout) {
    const response = await fetch(url, { headers: { 'User-Agent': 'RL-DemoLab' }, signal: AbortSignal.timeout(timeout) });
    if (!response.ok) throw new Error(`BakkesMod updater returned HTTP ${response.status}`);
    return response;
  }
  const response = await (await get(updateUrl(version), 10000)).json();
  const supported = response?.gameinfo?.egsbuildids;
  if (epicBuild && typeof supported === 'string' && supported.trim() &&
      !supported.split(',').some(id => id.trim() === epicBuild)) {
    throw Object.assign(new Error('BakkesMod does not yet support Rocket League ' + epicBuild +
      '. Stopped before launch. Try again after a compatibility update.'), { code: 'UNSUPPORTED_BUILD' });
  }
  const update = parseUpdate(response);
  if (!update || update.version === version) return;
  onUpdate(update.version);

  const temp = files.mkdtempSync(path.join(tempDir, 'demolab-bakkes-'));
  try {
    const zip = path.join(temp, 'bakkesmod.zip'), extracted = path.join(temp, 'extracted');
    files.writeFileSync(zip, Buffer.from(await (await get(update.url, 120000)).arrayBuffer()));
    // PowerShell joins -Command arguments into source code. Pass paths as data through the environment.
    const stderr = await new Promise((resolve, reject) => exec('powershell', ['-NoProfile', '-Command',
      "$ErrorActionPreference='Stop'; Expand-Archive -LiteralPath $env:DEMO_LAB_UPDATE_ZIP -DestinationPath $env:DEMO_LAB_UPDATE_DIR -Force"],
    { windowsHide: true, env: { ...process.env, DEMO_LAB_UPDATE_ZIP: zip, DEMO_LAB_UPDATE_DIR: extracted } },
    (error, stdout, stderr) => error ? reject(error) : resolve(stderr)));
    if (stderr?.length) throw new Error(`BakkesMod archive extraction wrote to stderr: ${stderr.trim()}`);
    const entries = new Set(archiveFiles(files, extracted));
    if (!entries.has('version.txt') || parseVersion(files.readFileSync(path.join(extracted, 'version.txt'), 'utf8')) !== update.version) {
      throw new Error(`BakkesMod archive does not contain version ${update.version}`);
    }
    if (!entries.has(path.join('dll', 'bakkesmod.dll'))) throw new Error('BakkesMod archive does not contain dll/bakkesmod.dll');
    if (await isGameRunning()) return;
    const realBakkesDir = files.realpathSync(bakkesDir);
    const cfg = checkDestination(files, realBakkesDir, 'cfg', warn);
    if (cfg?.exists) {
      const backup = path.join(dataDir, 'bakkes-backup', `${version}-${now()}`, 'cfg');
      files.cpSync(cfg.dest, backup, { recursive: true });
    }
    applyUpdate(files, extracted, realBakkesDir, update.version, warn);
  } finally {
    files.rmSync(temp, { recursive: true, force: true });
  }
}

module.exports = { updateBakkes, updateUrl, parseUpdate, shouldCopyUpdateFile };
