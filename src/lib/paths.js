'use strict';
const fs = require('node:fs');
const path = require('node:path');
const { execFileSync } = require('node:child_process');

function expandEnv(value, env = process.env) {
  const vars = Object.fromEntries(Object.entries(env).map(([k, v]) => [k.toUpperCase(), v]));
  return value.replace(/%([^%]+)%/g, (all, key) => vars[key.toUpperCase()] ?? all);
}
function documentsDir({ exec = execFileSync, env = process.env } = {}) {
  try {
    const output = exec('reg', ['query', 'HKCU\\Software\\Microsoft\\Windows\\CurrentVersion\\Explorer\\User Shell Folders', '/v', 'Personal'],
      { encoding: 'utf8', windowsHide: true, timeout: 5000 });
    const value = /^\s*Personal\s+REG_(?:EXPAND_)?SZ\s+(.+?)\s*$/mi.exec(String(output));
    if (value) return expandEnv(value[1], env);
  } catch {}
  return path.win32.join(env.USERPROFILE || env.HOME || '', 'Documents');
}
function replayDirs(settings = {}, options = {}) {
  const exists = options.exists || (dir => { try { return fs.statSync(dir).isDirectory(); } catch { return false; } });
  const base = path.win32.join(documentsDir(options), 'My Games', 'Rocket League', 'TAGame');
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
module.exports = { expandEnv, documentsDir, replayDirs, rrrocketPath };
