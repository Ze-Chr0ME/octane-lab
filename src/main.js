'use strict';
const { app, BrowserWindow, ipcMain, dialog, shell, Menu, clipboard, nativeImage } = require('electron');
const fs = require('node:fs');
const path = require('node:path');
const os = require('node:os');
const { randomUUID } = require('node:crypto');
const { Settings } = require('./lib/settings');
const { Store } = require('./lib/store');
const { replayDirs, rrrocketPath } = require('./lib/paths');
const { Clipper } = require('./lib/clips/clipper');
const { GameLauncher } = require('./lib/clips/launch');
const { createMontage } = require('./lib/clips/montage');
const { progress } = require('./lib/progress');
const { Updater } = require('./lib/updater');
const hasArg = key => process.argv.some(a => a === `--${key}` || a.startsWith(`--${key}=`));
const arg = key => process.argv.find(a => a.startsWith(`--${key}=`))?.slice(key.length + 3);
const screenshotMode = hasArg('screenshot');
const hiddenMode = ['screenshot', 'mock', 'route', 'size', 'verify'].some(hasArg);
const screenshot = arg('screenshot');
const mock = hasArg('mock');
const size = /^(\d{3,4})x(\d{3,4})$/.exec(arg('size') || '1600x1000');
// Electron's default fatal-error dialog would otherwise appear in unattended runs.
if (hiddenMode) dialog.showErrorBox = () => {};
for (const stream of [process.stdout, process.stderr]) stream.on('error', error => { if (error.code !== 'EPIPE') throw error; });
if (!size || +size[1] < 1000 || +size[2] < 680 ||
    (screenshotMode && (!screenshot || !path.isAbsolute(screenshot) || path.extname(screenshot).toLowerCase() !== '.png'))) {
  console.error('Use --screenshot=<absolute PNG path> and --size=1600x1000'); app.exit(2); return;
}
const delay = Math.min(25000, +arg('delay') || 1500);
// Hard timeout follows the requested settle delay.
if (screenshotMode) setTimeout(() => app.exit(1), delay + 15000).unref();
app.setName('rl-demolab');
app.setPath('userData', path.join(app.getPath('appData'), 'rl-demolab'));
if (mock) app.setPath('userData', fs.mkdtempSync(path.join(os.tmpdir(), 'rl-demolab-mock-')));
let win, settings, store, clipper, updater;
const analysis = () => require('./lib/rl/analysis');
const send = (channel, value) => { if (win && !win.isDestroyed()) win.webContents.send(channel, value); };
const profile = () => store.profile(settings.get().meId);
function resolveHighlight(item, who) {
  const { matchId, highlightId } = item || {};
  if (typeof matchId !== 'string' || !/^[0-9A-F]{32}$/.test(matchId) || typeof highlightId !== 'string') {
    throw new Error('Invalid match or highlight ID');
  }
  const entry = store.index.entries[matchId], match = entry?.summary && store.tryLoad(matchId);
  if (!match || !fs.existsSync(entry.file)) throw new Error('Replay file or analysis is unavailable');
  const a = analysis(), me = who || profile().id;
  const perspectives = who ? [who] : new Set([me, ...match.players.map(p => p.id)]);
  for (const id of perspectives) {
    const highlight = (store.derived(matchId, `hl|${id}`, m => a.highlights(m, id)) || []).find(h => h.id === highlightId);
    if (highlight) {
      const player = match.players.find(p => p.id === highlight.player)?.name;
      if (!player) throw new Error('Highlight player is unavailable');
      return { match, highlight, player, file: path.resolve(entry.file) };
    }
  }
  throw new Error('Highlight not found in this replay');
}
// Asked from Windows, not read with reg.exe, whose output garbles accents in the path.
function documents() {
  try { return app.getPath('documents'); } catch { return path.join(app.getPath('home'), 'Documents'); }
}
function folders() {
  // Mock runs never discover or scan the user's real Rocket League folders.
  const dirs = mock ? [path.resolve(__dirname, '../test/fixtures')] : replayDirs(settings.get(), { documents: documents() });
  const imported = path.join(app.getPath('userData'), 'imported');
  return [...new Set([...dirs, ...(fs.existsSync(imported) ? [imported] : [])])];
}
function registerIpc() {
  const handle = (name, fn) => ipcMain.handle(`rl:${name}`, async (_event, ...args) => {
    try { return { ok: true, value: await fn(...args) }; }
    catch (error) { return { ok: false, error: error.message || 'Operation failed' }; }
  });
  handle('env', () => ({ dataDir: app.getPath('userData'), replayDirs: folders(), rrrocketFound: fs.existsSync(rrrocketPath({ appDir: app.getAppPath() })), version: app.getVersion() }));
  handle('profile', profile);
  // The index caches one player's summaries; other players come from the derived cache so they never evict it.
  const summariesOf = who => {
    const me = profile().id;
    if (!who || who === me) return store.summaries(me);
    return store.entries().filter(([, e]) => e.summary.players?.some(p => p.id === who))
      .map(([id]) => store.derived(id, `sum|${who}`, m => analysis().summarize(m, who), () => 50)).filter(Boolean)
      .sort((a, b) => String(b.date || '').localeCompare(String(a.date || '')));
  };
  handle('summaries', summariesOf);
  handle('progress', who => progress(summariesOf(who)));
  // Everyone else in the player's matches, one line per player and match: the average Compare measures against.
  handle('lobby', who => {
    const me = who || profile().id;
    return store.entries().filter(([, e]) => e.summary.players?.some(p => p.id === me)).flatMap(([id]) =>
      store.derived(id, `lobby|${me}`, m => analysis().scoreboard(m).teams.flatMap(t => t.players.filter(p => !p.bot && p.id !== me && p.timePlayed >= 60).map(p => {
        const { profile: _p, party: _q, ...line } = p;
        return { id: m.id, date: m.date, duration: m.duration, playlist: m.playlist, teamSize: m.teamSize, matchType: m.matchType, won: m.winner == null ? null : m.winner === p.team, me: line };
      })), () => 50) || []);
  });
  // Ball flights before the goals of a few matches, for the pitch on Overview and Session.
  handle('goals', (ids, who) => (Array.isArray(ids) ? ids.slice(0, 60) : []).flatMap(id => {
    const m = store.tryLoad(String(id)); return m && !/dropshot|hoops/.test(m.playlist?.category || '') ? analysis().goalPaths(m, who || profile().id) : [];
  }));
  // The player card: copied to the clipboard and saved to Pictures.
  handle('saveCard', async dataUrl => {
    if (typeof dataUrl !== 'string' || !dataUrl.startsWith('data:image/png;base64,')) throw new Error('Invalid picture');
    const image = nativeImage.createFromDataURL(dataUrl); if (image.isEmpty()) throw new Error('Invalid picture');
    if (hiddenMode) return null;
    const dir = path.join(app.getPath('pictures'), 'Octane Lab'), file = path.join(dir, `Player card ${new Date().toISOString().slice(0, 19).replace(/[T:]/g, '-')}.png`);
    await fs.promises.mkdir(dir, { recursive: true }); await fs.promises.writeFile(file, image.toPNG());
    clipboard.writeImage(image); shell.showItemInFolder(file); return file;
  });
  handle('getSettings', () => settings.get());
  handle('setSettings', patch => {
    const before = JSON.stringify(settings.get().replayDirs), value = hiddenMode ? settings.validate(patch) : settings.save(patch); // verification runs never change the user's settings
    if (JSON.stringify(value.replayDirs) !== before) { store.watch(folders); void store.scan(folders).catch(error => console.error(error.message)); }
    return value;
  });
  handle('listMatches', () => store.summaries(profile().id));
  handle('match', (id, who) => {
    const m = store.tryLoad(id), me = who || profile().id, a = analysis();
    if (!m) throw new Error('Replay data unavailable; it will be read again on the next scan.');
    return { summary: a.summarize(m, me), scoreboard: a.scoreboard(m), timeline: a.timeline(m), highlights: a.highlights(m, me),
      review: a.concededReview(m, me), kickoffs: a.kickoffs(m, me), players: m.players, goals: m.goals, map: m.map, date: m.date, duration: m.duration,
      detail: { demoMatrix: a.demoMatrix(m), boost: a.boostEconomy(m), pressure: a.pressure(m), touches: a.touchKinds(m), scored: a.scoredReview(m, me) } };
  });
  handle('replay', id => {
    const m = store.tryLoad(id);
    if (!m) throw new Error('Replay data unavailable; it will be read again on the next scan.');
    return Object.fromEntries(['tracks', 'players', 'goals', 'events', 'touches', 'map', 'duration'].map(k => [k, m[k]]));
  });
  handle('heat', (opts = {}) => {
    if (!opts || !['position', 'touches', 'goals', 'shots', 'demos'].includes(opts.kind)) throw new Error('Invalid heatmap kind');
    const player = opts.player ?? null;
    return store.entries().flatMap(([id, entry]) => {
      if (opts.map && opts.map !== entry.summary.map) return [];
      return store.derived(id, `heat|${player}|${opts.kind}`, m => analysis().heatPoints(m, { player, kind: opts.kind }).map(p => ({ ...p, matchId: id }))) || [];
    });
  });
  handle('players', () => store.players());
  handle('allHighlights', who => {
    const me = who || profile().id;
    return store.entries().sort((a, b) => String(b[1].summary.date || '').localeCompare(String(a[1].summary.date || ''))).flatMap(([id, entry]) =>
      (store.derived(id, `hl|${me}`, m => analysis().highlights(m, me)) || []).map(h => ({ matchId: id, date: entry.summary.date, map: entry.summary.map, ...h })));
  });
  // Compact per-match details for `who` (every indexed match they played), newest first, from the derived cache.
  handle('matches', who => {
    const me = who || profile().id, a = analysis();
    return store.entries().filter(([, e]) => e.summary.players?.some(p => p.id === me))
      .sort((x, y) => String(y[1].summary.date || '').localeCompare(String(x[1].summary.date || '')))
      .flatMap(([id]) => store.derived(id, `light|${me}`, m => ({ summary: a.summarize(m, me),
        scoreboard: { teams: a.scoreboard(m).teams.map(t => ({ team: t.team, players: t.players.map(p => ({ id: p.id, name: p.name, team: p.team })) })) },
        review: a.concededReview(m, me), goals: (m.goals || []).map(g => ({ t: g.t })) }), () => 50) || []);
  });
  handle('rescan', () => store.freshScan(folders));
  handle('importReplay', async () => {
    if (hiddenMode) return { added: 0 };
    const selection = await dialog.showOpenDialog(win, { title: 'Import Rocket League replay', properties: ['openFile', 'multiSelections'], filters: [{ name: 'Rocket League replay', extensions: ['replay'] }] });
    if (selection.canceled) return { added: 0 };
    const dir = path.join(app.getPath('userData'), 'imported'); fs.mkdirSync(dir, { recursive: true });
    let skipped = 0;
    for (const file of selection.filePaths) {
      if (path.extname(file).toLowerCase() !== '.replay') throw new Error('Choose a .replay file');
      if (store.has(await store.identify(file))) { skipped++; continue; }
      await fs.promises.copyFile(file, path.join(dir, `${randomUUID()}.replay`), fs.constants.COPYFILE_EXCL);
    }
    const result = await store.freshScan(folders); store.watch(folders); return { added: result.added, skipped };
  });
  handle('openReplayFolder', async () => {
    if (hiddenMode) return;
    const dir = folders()[0]; if (!dir) throw new Error('No replay folder found');
    const error = await shell.openPath(dir); if (error) throw new Error(error);
  });
  handle('reveal', file => {
    if (typeof file !== 'string' || !path.isAbsolute(file) || !fs.existsSync(file)) throw new Error('Path not found');
    const rel = path.relative(app.getPath('userData'), path.resolve(file));
    const clip = clipper.index.list().some(c => [c.file, c.thumb].some(f => f && path.resolve(f) === path.resolve(file)));
    if (!clip && !store.hasFile(file) && (rel.startsWith('..') || path.isAbsolute(rel))) throw new Error('Path not allowed');
    if (!hiddenMode) shell.showItemInFolder(file);
  });
  handle('clipStatus', () => clipper.status());
  handle('installPlugin', () => clipper.installPlugin());
  handle('record', (items, opts) => clipper.record(items, opts));
  handle('cancelRecord', () => clipper.cancelRecord());
  handle('scanHistory', () => clipper.scanHistory());
  handle('cancelHistory', () => clipper.cancelHistory());
  handle('updateState', () => updater.state());
  handle('checkUpdate', () => (hiddenMode ? updater.state() : updater.check()));
  handle('installUpdate', () => {
    const busy = clipper.busyReason();
    if (busy) throw new Error(`${busy}. Try again when it is finished.`);
    updater.install({ relaunch: true }); app.quit();
  });
  handle('listClips', () => clipper.index.list());
  handle('deleteClip', id => clipper.index.delete(id));
  handle('montage', (ids, name, opts) => createMontage(clipper, ids, name, opts, update => send('rl:montageUpdate', update)));
  handle('watchInGame', (matchId, highlightId) => clipper.watchInGame(matchId, highlightId));
  handle('openPath', p => {
    if (typeof p !== 'string' || !path.isAbsolute(p)) throw new Error('Invalid path');
    const target = path.resolve(p), stat = fs.statSync(target, { throwIfNoEntry: false });
    if (!stat?.isDirectory() && ((stat && !stat.isFile()) || path.extname(target).toLowerCase() !== '.mp4' ||
        !clipper.index.read().some(e => typeof e?.file === 'string' && path.resolve(e.file).toLowerCase() === target.toLowerCase()))) {
      throw new Error('Path must be a folder or a saved clip');
    }
    return hiddenMode ? '' : shell.openPath(target);
  });
}
function createWindow() {
  Menu.setApplicationMenu(null);
  const icon = path.resolve(__dirname, '../build/icon.png');
  win = new BrowserWindow({ width: +size[1], height: +size[2], minWidth: 1000, minHeight: 680,
    show: false, title: 'Octane Lab', backgroundColor: '#0c0d0f', ...(fs.existsSync(icon) ? { icon } : {}),
    webPreferences: { offscreen: hiddenMode, contextIsolation: true, nodeIntegration: false, sandbox: true,
      preload: path.join(__dirname, 'preload.js'), backgroundThrottling: false, devTools: !app.isPackaged } });
  const current = win;
  current.webContents.setZoomFactor(1);
  current.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
  current.webContents.on('will-navigate', event => event.preventDefault());
  // The interface itself never uses the network.
  current.webContents.session.webRequest.onBeforeRequest({ urls: ['http://*/*', 'https://*/*', 'ws://*/*', 'wss://*/*'] }, (_details, callback) => callback({ cancel: true }));
  if (!hiddenMode) current.once('ready-to-show', () => current.show());
  if (hiddenMode) current.webContents.on('console-message', (e) => { if (e.level === 'error' || e.level === 'warning') process.stderr.write(`[renderer ${e.level}] ${e.message} (${e.sourceId}:${e.lineNumber})
`); });
  if (screenshotMode) current.webContents.once('did-finish-load', async () => {
    try {
      await current.webContents.executeJavaScript('document.fonts.ready.then(() => true)');
      await new Promise(resolve => setTimeout(resolve, delay));
      // Verification only: run renderer steps (e.g. open a view or a match) before the capture.
      if (!app.isPackaged && arg('eval')) { await current.webContents.executeJavaScript(`Promise.resolve().then(async () => { ${arg('eval')} })`); await new Promise(resolve => setTimeout(resolve, 2500)); }
      const image = await current.webContents.capturePage();
      if (image.isEmpty()) throw new Error('Screenshot is empty');
      await fs.promises.mkdir(path.dirname(screenshot), { recursive: true });
      await fs.promises.writeFile(screenshot, image.toPNG()); app.exit(0);
    } catch (error) { console.error('Screenshot failed:', error.message); app.exit(1); }
  });
  current.on('closed', () => { win = null; });
  void current.loadFile(path.join(__dirname, 'renderer/index.html'), { hash: (arg('route') || '#/overview').replace(/^#/, '') })
    .catch(error => { console.error(error.message); if (hiddenMode) app.exit(1); });
}
app.whenReady().then(() => {
  if (app.isPackaged) app.setAppUserModelId('com.demolab.rl');
  settings = new Settings(app.getPath('userData'));
  if (mock) settings.save({ replayDirs: [path.resolve(__dirname, '../test/fixtures')] });
  const dataDir = app.getPath('userData'), appDir = app.getAppPath(), parserPath = rrrocketPath({ appDir });
  store = new Store(dataDir, { appVersion: app.getVersion(), parserPath });
  clipper = new Clipper({ dataDir, appDir, parserPath, settings, launcher: new GameLauncher({ documents }), videosDir: app.getPath('videos'), appData: app.getPath('appData'),
    resolveHighlight, window: () => win, update: (owner, payload) => {
      const target = BrowserWindow.getFocusedWindow() || owner;
      if (target && !target.isDestroyed()) target.webContents.send('rl:recordUpdate', payload);
    }, historyUpdate: payload => send('rl:historyUpdate', payload), trash: file => shell.trashItem(file), disabled: hiddenMode });
  // A clip session that ended without cleanup (the app or the game crashed) left the windowed clip size in the
  // game's settings: put the user's display settings back.
  if (!hiddenMode && !mock) clipper.launcher.clearEpicBuild();
  if (!hiddenMode && !mock) void clipper.launcher.restoreDisplay().catch(error => console.warn(`Could not restore display settings: ${error.message}`));
  store.on('scanProgress', value => send('rl:scanProgress', value));
  // One event per scan burst: ids of every match added or updated since the last event.
  let addedIds = [], addedTimer;
  store.on('matchAdded', value => {
    addedIds.push(value.id); clearTimeout(addedTimer);
    addedTimer = setTimeout(() => { send('rl:matchAdded', { ids: [...new Set(addedIds.splice(0))] }); }, 500);
  });
  store.on('scanError', error => console.error('Scan:', error.message));
  // Node's fetch, not Electron's net.fetch: createWindow blocks all network use of the default session.
  updater = new Updater({ dir: path.join(dataDir, 'updates'), version: app.getVersion(), installed: app.isPackaged, onChange: value => send('rl:updateState', value) });
  if (!hiddenMode) { void updater.check(); setInterval(() => void updater.check(), 6 * 3600000).unref(); }
  registerIpc(); createWindow(); store.watch(folders);
  void store.scan(folders).catch(error => console.error('Scan:', error.message));
}).catch(error => { console.error(error.message); app.exit(1); });
app.on('window-all-closed', () => app.quit());
let stoppingClips = false;
app.on('before-quit', event => {
  if (!stoppingClips && (clipper?.history || clipper?.job || clipper?.watching)) {
    event.preventDefault();
    stoppingClips = true;
    void clipper.stop().then(() => app.quit());
  }
});
app.on('will-quit', () => {
  store?.close();
  // An update that is ready installs once the app is closed. "Restart to update" has already started its installer.
  try { if (updater?.file) updater.install({ relaunch: false }); } catch (error) { console.error('Update:', error.message); }
});
