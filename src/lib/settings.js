'use strict';
const fs = require('node:fs');
const path = require('node:path');
const { randomUUID } = require('node:crypto');
const DEFAULTS = { meId: null, replayDirs: [], ui: {}, clips: {
  outputDir: '', bakkesDir: '', ffmpegPath: '', encoder: 'auto', outputIdx: 0, fps: 60, bitrateMbps: 40,
  audioDevice: null, gameAudio: true, muteGame: true, muteOutput: '', hideGame: true, preroll: 1.0, camera: '', showNames: false, keepRaw: false, closeGame: true, captureVersion: 2, capture: 'isolated', resolution: '1920x1080', rlDir: '', bakkesExe: ''
} };
function writeJson(file, value) {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  const tmp = `${file}.${randomUUID()}.tmp`;
  try { fs.writeFileSync(tmp, JSON.stringify(value, null, 2)); fs.renameSync(tmp, file); }
  finally { fs.rmSync(tmp, { force: true }); }
}
// Removes orphaned atomic-write temp files left by a crash.
function sweepTmp(dir) {
  try { for (const name of fs.readdirSync(dir)) if (/.tmp$/i.test(name)) fs.rmSync(path.join(dir, name), { force: true }); } catch {}
}
class Settings {
  constructor(dataDir) {
    this.file = path.join(dataDir, 'settings.json'); this.value = structuredClone(DEFAULTS);
    try {
      const saved = JSON.parse(fs.readFileSync(this.file, 'utf8'));
      if (saved.clips?.capture === 'window' && !saved.clips.captureVersion && saved.clips.hideGame !== false) saved.clips.capture = 'isolated';
      this.value = this.validate(saved);
    } catch {}
  }
  validate(patch) {
    if (!patch || typeof patch !== 'object' || Array.isArray(patch)) throw new Error('Invalid settings');
    const value = { ...this.value, ...Object.fromEntries(Object.keys(DEFAULTS).filter(k => Object.hasOwn(patch, k)).map(k => [k, patch[k]])) };
    if (value.meId !== null && (typeof value.meId !== 'string' || !value.meId.length)) throw new Error('Invalid player ID');
    if (!Array.isArray(value.replayDirs) || value.replayDirs.some(d => typeof d !== 'string' || !d || d.includes('\0'))) throw new Error('Invalid replay folders');
    if (!value.ui || typeof value.ui !== 'object' || Array.isArray(value.ui)) throw new Error('Invalid UI preferences');
    value.ui = { ...this.value.ui, ...value.ui };
    if (!value.clips || typeof value.clips !== 'object' || Array.isArray(value.clips)) throw new Error('Invalid clip settings');
    value.clips = { ...this.value.clips, ...value.clips };
    const c = value.clips;
    c.captureVersion = 2;
    if ([c.outputDir, c.bakkesDir, c.ffmpegPath, c.encoder, c.camera, c.rlDir, c.bakkesExe, c.muteOutput].some(v => typeof v !== 'string' || v.includes('\0')) ||
        !Number.isInteger(c.outputIdx) || c.outputIdx < 0 || !Number.isInteger(c.fps) || c.fps < 1 ||
        !Number.isFinite(c.bitrateMbps) || c.bitrateMbps <= 0 || !Number.isFinite(c.preroll) || c.preroll < 0 ||
        (c.audioDevice !== null && (typeof c.audioDevice !== 'string' || c.audioDevice.includes('\0'))) ||
        typeof c.showNames !== 'boolean' || typeof c.keepRaw !== 'boolean' || typeof c.closeGame !== 'boolean' || typeof c.gameAudio !== 'boolean' || typeof c.muteGame !== 'boolean' || typeof c.hideGame !== 'boolean' ||
        !['isolated', 'window', 'screen'].includes(c.capture) || !/^\d{3,4}x\d{3,4}$/.test(c.resolution)) throw new Error('Invalid clip settings');
    return structuredClone(value);
  }
  get() { return structuredClone(this.value); }
  save(patch) { const value = this.validate(patch); writeJson(this.file, value); this.value = value; return this.get(); }
}
module.exports = { Settings, DEFAULTS, writeJson, sweepTmp };
