'use strict';
const fs = require('node:fs');
const path = require('node:path');

function expandEnv(value, env = process.env) {
  const vars = Object.fromEntries(Object.entries(env).map(([k, v]) => [k.toUpperCase(), v]));
  return value.replace(/%([^%]+)%/g, (all, key) => vars[key.toUpperCase()] ?? all);
}
function replayDirs(settings, options) {
  const exists = options.exists || (dir => { try { return fs.statSync(dir).isDirectory(); } catch { return false; } });
  const base = path.win32.join(options.documents, 'My Games', 'Rocket League', 'TAGame');
  const dirs = [path.win32.join(base, 'Demos'), path.win32.join(base, 'DemosEpic'), ...(settings.replayDirs || []).map(d => expandEnv(d, options.env))];
  const seen = new Set();
  return dirs.filter(dir => {
    const key = path.resolve(dir).toLowerCase();
    if (seen.has(key) || !exists(dir)) return false;
    seen.add(key); return true;
  });
}
function rrrocketPath({ appDir = path.resolve(__dirname, '../..'), resourcesPath = process.resourcesPath, exists = fs.existsSync } = {}) {
  const roots = [appDir, resourcesPath && path.join(resourcesPath, 'app'), resourcesPath && path.dirname(resourcesPath)].filter(Boolean);
  const files = roots.map(root => path.join(root, 'vendor', 'rrrocket', 'rrrocket.exe'));
  return files.find(exists) || files[0];
}
module.exports = { expandEnv, replayDirs, rrrocketPath };
