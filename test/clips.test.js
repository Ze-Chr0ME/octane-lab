'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const vm = require('node:vm');
const { EventEmitter } = require('node:events');
const { Settings, writeJson } = require('../src/lib/settings');
const { Bridge, insertPluginLoad, parseRconConfig } = require('../src/lib/clips/bridge');
const { Clipper, ClipIndex, frameAt, offsetFromSamples, clipRange, clipId, clipEntry } = require('../src/lib/clips/clipper');
const { GameLauncher, parseEpicManifest, parseSteamLibraries, chooseLaunchCommand, parseLaunchEac, parseTasklist, canAutoLaunch } = require('../src/lib/clips/launch');
const { updateBakkes, updateUrl, parseUpdate, shouldCopyUpdateFile } = require('../src/lib/clips/bakkesUpdate');
const recorder = require('../src/lib/clips/recorder');
const { createMontage, montageFilter, videoBitrate, montageFilename, montageEntry } = require('../src/lib/clips/montage');

test('montage filter normalizes video and supplies silence only for mixed audio', () => {
  const first = { width: 1280, height: 720, fps: '60/1', duration: 4, audio: true };
  const second = { width: 640, height: 480, fps: '30/1', duration: 2, audio: false };
  const mixed = montageFilter([first, second]);
  assert.equal(mixed.audio, true);
  assert.equal((mixed.graph.match(/scale=1280:720.*?pad=1280:720.*?fps=60\/1/g) || []).length, 2);
  assert.match(mixed.graph, /anullsrc=.*atrim=duration=2\[a1\]/);
  assert.match(mixed.graph, /\[v0\]\[a0\]\[v1\]\[a1\]concat=n=2:v=1:a=1\[v\]\[a\]$/);
  const silent = montageFilter([second, second]);
  assert.equal(silent.audio, false);
  assert.match(silent.graph, /\[v0\]\[v1\]concat=n=2:v=1:a=0\[v\]$/);
});

test('montage size target reserves bitrate for audio and container overhead', () => {
  assert.equal(videoBitrate(0, 20, true), 0);
  assert.equal(videoBitrate(10, 20, false), 3920);
  assert.equal(videoBitrate(10, 20, true), 3792);
  assert.throws(() => videoBitrate(0.1, 20, true), /too small/);
});

test('montage filename handles unsafe names and montage entries work with the clip index', async t => {
  const createdAt = '2026-11-18T12:00:00.000Z';
  assert.equal(montageFilename('', createdAt), 'Montage 2026-11-18');
  assert.equal(montageFilename('..', createdAt), 'Montage 2026-11-18');
  assert.equal(montageFilename('a/b: c. ', createdAt), 'a_b_ c');
  assert.equal(montageFilename('NUL.mp4', createdAt), '_NUL.mp4');
  const dir = temp(t);
  const file = path.join(dir, 'test.mp4'), thumb = path.join(dir, 'test.jpg');
  const trashed = [], index = new ClipIndex(dir, async p => { trashed.push(p); fs.unlinkSync(p); });
  for (const target of [file, thumb]) fs.writeFileSync(target, '');
  const entry = montageEntry({ id: 'm', file, thumb, name: '', duration: 6, createdAt,
    clips: [{ id: 'a', map: 'Arena' }, { id: 'b', map: 'Arena, Stadium' }] });
  assert.deepEqual(entry, { id: 'm', kind: 'montage', file, thumb, title: 'Montage', map: 'Arena, Stadium',
    tags: ['Montage'], duration: 6, score: null, createdAt, parts: ['a', 'b'] });
  index.add(entry);
  assert.deepEqual(index.list(), [entry]);
  await index.delete('m');
  assert.deepEqual(trashed, [thumb, file]);
  assert.deepEqual(index.read(), []);
});

function temp(t) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'rl-clips-test-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  return dir;
}

test('frameAt finds the first frame on or after a replay-world time', () => {
  const times = [12, 12.1, 12.1, 12.2];
  assert.deepEqual([0, 12, 12.1, 12.15, 12.3].map(t => frameAt(times, t)), [0, 0, 1, 3, 4]);
  assert.equal(frameAt([], 1), 0);
});

test('samples align the replay and capture clocks using the median valid offset', () => {
  const times = [12, 13, 14], sample = (frame, now, inReplay = true) => ({ frame, now, inReplay });
  const samples = [sample(0, 22000), sample(1, 23100), sample(2, 50000), sample(10, 999), sample(0, 0, false), sample(null, 100)];
  assert.equal(offsetFromSamples(samples, times), 10100);
  assert.equal(offsetFromSamples(samples.slice(0, 2), times), 10050);
  assert.equal(offsetFromSamples(samples.slice(3), times), null);
  assert.deepEqual(clipRange({ start: 12, end: 16 }, 10000, 23000, 2), { from: 0, to: 2 });
  assert.deepEqual(clipRange({ start: 13.25, end: 14.5 }, 10000, 23000, 3), { from: 0.25, to: 1.5 });
  assert.deepEqual(clipRange({ start: 11, end: 12 }, 10000, 23000, 3), { from: 0, to: 0 });
  assert.deepEqual(clipRange({ start: 17, end: 18 }, 10000, 23000, 3), { from: 3, to: 3 });
});

test('clip entry uses the highlight label, goals strictly before it and stars times 25', () => {
  const id = clipId('match', 'goal-4', '012a');
  const match = { id: 'match', map: 'Map_P', date: '2026-11-01T00:00:00.000Z', goals: [{ t: 12 }, { t: 18 }, { t: 18.1 }] };
  const highlight = { id: 'goal-4', kind: 'goal', label: 'Goal', t: 18, stars: 3 };
  const createdAt = '2026-11-18T00:00:00.000Z';
  assert.deepEqual(clipEntry({ id, file: 'v.mp4', thumb: 'x.jpg', match, highlight, player: 'Player', duration: 9.4, createdAt }),
    { id: 'match_goal-4_012a', kind: 'clip', file: 'v.mp4', thumb: 'x.jpg', title: 'Goal', map: 'Map_P',
      round: 2, score: 75, duration: 9.4, createdAt, matchDate: match.date, matchId: 'match', highlightId: 'goal-4',
      player: 'Player', weapons: [], tags: ['goal'] });
});

test('plugin cfg insertion keeps existing bytes and is idempotent', () => {
  const cfg = '// plugin load demolabbridge\r\nplugin load other';
  const expected = cfg + '\r\nplugin load demolabbridge\r\n';
  assert.equal(insertPluginLoad(cfg), expected);
  assert.equal(insertPluginLoad(expected), expected);
  const existing = '\uFEFF  plugin LOAD "DemoLabBridge" // already configured';
  assert.equal(insertPluginLoad(existing), existing);
  assert.equal(insertPluginLoad(''), 'plugin load demolabbridge\n');
});

test('RCON cfg permits quoted values and comments and uses the last active setting', () => {
  assert.deepEqual(parseRconConfig('// rcon_port 123\r\nrcon_password "abc // 123" // comment\r\nrcon_port 9999\r\nrcon_port "9002" // new'),
    { password: 'abc // 123', port: 9002 });
  assert.deepEqual(parseRconConfig('rcon_password abc//comment\nrcon_port 65536'), { password: 'abc', port: null });
  assert.deepEqual(parseRconConfig(''), { password: '', port: null });
});

test('bridge tolerates malformed status and handles acknowledgements, errors and cancellation', async t => {
  const dir = temp(t), bridge = new Bridge(dir);
  const statusFile = path.join(dir, 'status.json'), commandFile = path.join(dir, 'command.json');
  fs.writeFileSync(statusFile, '{"seq":');
  assert.equal(bridge.readStatus(), null);
  let seq = Date.now() + 100000, command;
  writeJson(statusFile, { seq });
  const lastSeen = seq;
  const loop = setInterval(() => {
    if (!fs.existsSync(commandFile)) return;
    const next = JSON.parse(fs.readFileSync(commandFile, 'utf8'));
    if (next.seq <= seq) return;
    command = next;
    seq = next.seq;
    writeJson(statusFile, { seq, error: next.op === 'view' ? 'Player unavailable' : null, frame: next.frame ?? null });
  }, 10);
  t.after(() => clearInterval(loop));
  let ack = await bridge.send('seek', { frame: 42 });
  assert.deepEqual(command, { op: 'seek', seq: lastSeen + 1, frame: 42 });
  assert.equal(ack.frame, 42);
  // Restarting the plugin resets its sequence, but the app keeps generating increasing commands.
  seq = 0;
  writeJson(statusFile, { seq });
  ack = await bridge.send('ping');
  assert.equal(ack.seq, lastSeen + 2);
  await assert.rejects(bridge.send('view', { focus: 'Missing' }), /Player unavailable/);
  await assert.rejects(bridge.waitFor(() => false, { timeoutMs: 10 }), /Timed out/);
  const controller = new AbortController();
  const waiting = bridge.waitFor(() => false, { signal: controller.signal });
  controller.abort();
  await assert.rejects(waiting, { name: 'AbortError' });
});

test('clip index persists entries, filters missing videos and preserves additions during trash', async t => {
  const dir = temp(t), trashed = [];
  let unblock, began;
  const pause = new Promise(resolve => { unblock = resolve; });
  const beganTrash = new Promise(resolve => { began = resolve; });
  const index = new ClipIndex(dir, async file => {
    trashed.push(file);
    began();
    await pause;
    fs.rmSync(file);
  });
  const clip = { id: 'clip', file: path.join(dir, 'clip.mp4'), thumb: path.join(dir, 'clip.jpg') };
  const missing = { id: 'missing', file: path.join(dir, 'missing.mp4'), thumb: path.join(dir, 'missing.jpg') };
  for (const file of [clip.file, clip.thumb]) fs.writeFileSync(file, '');
  index.add(clip); index.add(missing);
  assert.deepEqual(new ClipIndex(dir).list(), [clip]);
  const deleting = index.delete(clip.id);
  await beganTrash;
  assert.equal(index.delete(clip.id), deleting);
  index.add({ id: 'new', file: path.join(dir, 'new.mp4') });
  unblock();
  assert.equal(await deleting, true);
  assert.deepEqual(trashed, [clip.thumb, clip.file]);
  assert.deepEqual(index.list(), []);
  assert.deepEqual(index.read().map(e => e.id), ['missing', 'new']);
  assert.equal(await index.delete('missing'), true);
});

test('clip settings merge with defaults and status remains available in disabled mode', async t => {
  const dir = temp(t), settings = new Settings(dir);
  settings.save({ clips: { fps: 30, showNames: true } });
  settings.save({ clips: { keepRaw: true } });
  const persisted = new Settings(dir);
  assert.deepEqual(persisted.get().clips, {
    outputDir: '', bakkesDir: '', ffmpegPath: '', encoder: 'auto', outputIdx: 0, fps: 30, bitrateMbps: 40,
    audioDevice: null, gameAudio: true, muteGame: true, muteOutput: '', hideGame: true, preroll: 1, camera: '', showNames: true, keepRaw: true, closeGame: true, captureVersion: 2, capture: 'isolated', resolution: '1920x1080', rlDir: '', bakkesExe: ''
  });
  const launcher = new GameLauncher({ files: {}, exec: assert.fail, start: assert.fail });
  const clipper = new Clipper({ appDir: dir, appData: dir, dataDir: dir, videosDir: dir, settings: persisted, disabled: true, launcher });
  assert.deepEqual(await clipper.status(), { ffmpeg: recorder.findFfmpeg('', dir), bakkesDir: path.join(dir, 'bakkesmod', 'bakkesmod'),
    bakkesFound: false, pluginBuilt: false, pluginInstalled: false, pluginAlive: false, inReplay: false, recording: false,
    outputDir: path.join(dir, 'Octane Lab'), rlDir: null, rlFound: false, rlRunning: false, bakkesExe: null,
    bakkesRunning: false, playbackDevices: [], busy: false, canAutoLaunch: false });
  assert.throws(() => clipper.record([]), /Recording disabled in this mode/);
  await assert.rejects(createMontage(clipper, []), /Recording disabled in this mode/);
  await assert.rejects(clipper.installPlugin(), /Recording disabled in this mode/);
  await assert.rejects(clipper.watchInGame('match', 'highlight'), /Recording disabled in this mode/);
  assert.equal(clipper.cancelRecord(), true);
});

const epicDir = 'D:\\Epic Library\\Rocket League';
const steamLibrary = 'E:\\Steam Library';
const steamDir = path.win32.join(steamLibrary, 'steamapps', 'common', 'rocketleague');
const bakkesExe = 'C:\\Program Files\\BakkesMod\\BakkesMod.exe';
const steamVdf = '"libraryfolders" { // { "comment"\n "0" { "path" "C:\\\\Steam" "apps" { "440" "5" } } ' +
  '"1" { "path" "E:\\\\Steam Library" "apps" { "252950" "0" } } }';
const epicItem = JSON.stringify({ AppName: 'Sugar', InstallLocation: epicDir });
const gameFiles = dir => path.win32.join(dir, 'Binaries', 'Win64');
const epicArgs = ['-noeac', '-EpicPortal', '-epicapp=Sugar', '-epicenv=Prod'];
const windowedEpicArgs = [...epicArgs, '-windowed', '-ResX=1920', '-ResY=1080']; // Record uses the default background capture
const downloadUrl = 'https://example.test/bakkesmod.zip';
const updateResponse = { update_required: true, update_info: { trainer_version: 229, github_download_url: downloadUrl } };

test('BakkesMod updater builds a version URL and parses the download and fallback', () => {
  assert.equal(updateUrl(' 227\r\n'), 'https://updater.bakkesmod.com/updater/227');
  assert.throws(() => updateUrl('../227'), /Invalid BakkesMod version/);
  assert.equal(parseUpdate({ update_required: false }), null);
  assert.deepEqual(parseUpdate(updateResponse), { version: '229', url: downloadUrl });
  assert.deepEqual(parseUpdate({ update_required: true,
    update_info: { trainer_version: '229', download_url: downloadUrl } }), { version: '229', url: downloadUrl });
  assert.throws(() => parseUpdate({ update_required: true, update_info: {} }), /Invalid BakkesMod version/);
  assert.throws(() => parseUpdate({ update_required: 'false' }), /Invalid BakkesMod update response/);
});

test('BakkesMod update preserves existing cfg and data, backs up cfg and cleans its temp files', async t => {
  for (const file of ['cfg\\a', 'cfg/a', 'CFG\\a', 'DATA/x']) {
    assert.equal(shouldCopyUpdateFile(file, true), false);
    assert.equal(shouldCopyUpdateFile(file, false), true);
  }
  const dir = temp(t), bakkesDir = path.join(dir, 'Bakkes Mod');
  function put(root, file, value) {
    const dest = path.join(root, file);
    fs.mkdirSync(path.dirname(dest), { recursive: true });
    fs.writeFileSync(dest, value);
  }
  function read(root, file) { return fs.readFileSync(path.join(root, file), 'utf8'); }
  for (const file of ['cfg/plugins.cfg', 'data/x', 'dll/mod.dll', 'bakkesmod.log']) put(bakkesDir, file, 'original');
  for (const file of ['plugins/linked/x.dll', 'data/redirected/x', 'linked.dll']) put(bakkesDir, file, 'original');
  put(bakkesDir, 'version.txt', '227\r\n');

  const requests = [], progress = [], timeouts = [], warnings = [];
  const timeoutSignal = AbortSignal.timeout.bind(AbortSignal);
  t.mock.method(AbortSignal, 'timeout', ms => {
    timeouts.push(ms);
    return timeoutSignal(ms);
  });
  let updateTemp, checks = 0, gameStartsDuringUpdate = false, lockDll = false, archiveFailure, createLateCfg = false;
  const refresh = () => updateBakkes({ bakkesDir, dataDir: dir, onUpdate: version => progress.push(version),
    isGameRunning: async () => ++checks === 2 && gameStartsDuringUpdate }, {
    files: { ...fs,
      lstatSync(file) {
        if (['plugins/linked', 'linked.dll'].some(relative => file === path.join(bakkesDir, relative))) {
          return { isSymbolicLink: () => true };
        }
        return fs.lstatSync(file);
      },
      realpathSync(file) {
        if (file === path.join(bakkesDir, 'data/redirected')) return path.join(dir, 'outside');
        return fs.realpathSync(file);
      },
      copyFileSync(src, dest) {
        if (createLateCfg && path.basename(src) === 'late.cfg') put(bakkesDir, 'cfg/late.cfg', 'created during staging');
        fs.copyFileSync(src, dest);
      },
      renameSync(src, dest) {
        if (lockDll && path.basename(dest) === 'mod.dll') throw new Error('locked DLL');
        fs.renameSync(src, dest);
      }
    },
    now: () => 1234, tempDir: dir, warn: message => warnings.push(message),
    async fetch(url, { headers, signal }) {
      requests.push(url);
      assert.equal(headers['User-Agent'], 'RL-DemoLab');
      assert.equal(signal.aborted, false);
      return url === updateUrl('227') ? { ok: true, json: async () => updateResponse } :
        { ok: true, arrayBuffer: async () => Buffer.from('fake zip') };
    },
    exec(file, args, { env }, cb) {
      assert.equal(file, 'powershell');
      assert.deepEqual(args, ['-NoProfile', '-Command',
        "$ErrorActionPreference='Stop'; Expand-Archive -LiteralPath $env:DEMO_LAB_UPDATE_ZIP -DestinationPath $env:DEMO_LAB_UPDATE_DIR -Force"]);
      const { DEMO_LAB_UPDATE_ZIP: zip, DEMO_LAB_UPDATE_DIR: extracted } = env;
      updateTemp = path.dirname(zip);
      assert.equal(read(updateTemp, 'bakkesmod.zip'), 'fake zip');
      for (const file of ['cfg/plugins.cfg', 'cfg/new.cfg', 'cfg/late.cfg', 'data/x', 'dll/mod.dll', 'bakkesmod.log']) put(extracted, file, 'update');
      for (const file of ['plugins/linked/x.dll', 'data/redirected/x', 'linked.dll']) put(extracted, file, 'update');
      if (archiveFailure !== 'missing dll') put(extracted, 'dll/bakkesmod.dll', 'update');
      put(extracted, 'version.txt', archiveFailure === 'wrong version' ? '228' : '229\r\n');
      cb(archiveFailure === 'exit code' ? Object.assign(new Error('extraction failed'), { code: 1 }) : null,
        '', archiveFailure === 'stderr' ? 'partial extraction' : '');
    }
  });
  gameStartsDuringUpdate = true;
  await refresh();
  assert.equal(read(bakkesDir, 'version.txt').trim(), '227');
  assert.equal(fs.existsSync(updateTemp), false);
  assert.equal(fs.existsSync(path.join(dir, 'bakkes-backup')), false);

  gameStartsDuringUpdate = false;
  for (const [mode, message] of [['exit code', /extraction failed/], ['stderr', /partial extraction/],
    ['wrong version', /does not contain version 229/], ['missing dll', /does not contain dll\/bakkesmod.dll/]]) {
    archiveFailure = mode;
    await assert.rejects(refresh(), message);
    assert.equal(read(bakkesDir, 'version.txt').trim(), '227');
    assert.equal(read(bakkesDir, 'dll/mod.dll'), 'original');
    assert.equal(fs.existsSync(path.join(bakkesDir, 'dll/bakkesmod.dll')), false);
    assert.equal(fs.existsSync(path.join(dir, 'bakkes-backup')), false);
    assert.equal(fs.existsSync(updateTemp), false);
  }
  archiveFailure = undefined;
  checks = 0;
  lockDll = true;
  await assert.rejects(refresh(), /locked DLL/);
  assert.equal(read(bakkesDir, 'version.txt').trim(), '227');
  assert.equal(read(bakkesDir, 'dll/mod.dll'), 'original');
  assert.equal(fs.existsSync(path.join(bakkesDir, 'cfg/new.cfg')), false);
  assert.equal(fs.existsSync(updateTemp), false);

  lockDll = false;
  createLateCfg = true;
  checks = 0;
  await refresh();
  assert.equal(checks, 2);
  assert.deepEqual(requests, Array.from({ length: 7 }, () => [updateUrl('227'), downloadUrl]).flat());
  assert.deepEqual(timeouts, Array.from({ length: 7 }, () => [10000, 120000]).flat());
  assert.deepEqual(progress, Array(7).fill('229'));
  assert.equal(read(path.join(dir, 'bakkes-backup', '227-1234', 'cfg'), 'plugins.cfg'), 'original');
  for (const file of ['cfg/plugins.cfg', 'data/x', 'bakkesmod.log']) assert.equal(read(bakkesDir, file), 'original');
  assert.equal(read(bakkesDir, 'cfg/late.cfg'), 'created during staging');
  for (const file of ['cfg/new.cfg', 'dll/mod.dll', 'dll/bakkesmod.dll']) assert.equal(read(bakkesDir, file), 'update');
  for (const file of ['plugins/linked/x.dll', 'data/redirected/x', 'linked.dll']) {
    assert.equal(read(bakkesDir, file), 'original');
    assert.ok(warnings.some(message => message.includes(path.normalize(file))), file);
  }
  assert.equal(read(bakkesDir, 'version.txt').trim(), '229');
  assert.equal(fs.existsSync(updateTemp), false);
  assert.equal(fs.readdirSync(bakkesDir).some(name => name.startsWith('.demolab-update-')), false);
});

test('launch helpers parse Epic, Steam and tasklist and enforce offline launch commands', () => {
  assert.equal(parseEpicManifest('\uFEFF' + epicItem), epicDir);
  assert.equal(parseEpicManifest('{'), null);
  assert.equal(parseEpicManifest('{"AppName":"Other","InstallLocation":"G:/other"}'), null);
  assert.deepEqual(parseSteamLibraries(steamVdf), [steamLibrary]);
  assert.deepEqual(parseSteamLibraries(steamVdf.slice(0, -1)), []);
  const cwd = gameFiles(epicDir);
  assert.deepEqual(chooseLaunchCommand(epicDir, () => true, 'epic'), { exe: path.win32.join(cwd, 'Launcher.exe'), args: epicArgs, cwd });
  assert.deepEqual(chooseLaunchCommand(steamDir, () => true, 'steam').args, ['-noeac']);
  assert.deepEqual(chooseLaunchCommand(epicDir, p => p.endsWith('RocketLeague.exe'), 'epic'),
    { exe: path.win32.join(cwd, 'RocketLeague.exe'), args: ['-offline'], cwd });
  assert.equal(chooseLaunchCommand(epicDir, p => p.endsWith('RocketLeague_EAC.exe')), null);
  assert.deepEqual(parseTasklist('\uFEFF"BakkesMod.exe","1","Console","1","2,157 K"\r\n"rocketleague_EAC.EXE","2","Console"\r\n"LAUNCHER.EXE","3"'),
    { bakkesRunning: true, rlRunning: true, gameRunning: false, launcherRunning: true });
  assert.deepEqual(parseTasklist('"RocketLeague.exe","2","Console"\r\n"BakkesMod.exe.old","1","Console"'),
    { bakkesRunning: false, rlRunning: true, gameRunning: true, launcherRunning: false });
  assert.deepEqual(parseTasklist('INFO: No tasks are running'),
    { bakkesRunning: false, rlRunning: false, gameRunning: false, launcherRunning: false });
  const ready = { ffmpeg: 'ffmpeg.exe', bakkesFound: true, pluginBuilt: true, rlFound: true, bakkesExe, rlRunning: false, busy: false };
  assert.equal(canAutoLaunch(ready), true);
  for (const key of Object.keys(ready)) assert.equal(canAutoLaunch({ ...ready, [key]: !ready[key] }), false, key);
  assert.equal(canAutoLaunch({ ...ready, bakkesExe: null, bakkesRunning: true }), true);
});

test('Launch.log uses the last EAC state', () => {
  const yes = '[0001.23] EAC: bAntiCheatEnabled=(True)';
  const no = '[0002.34] EAC: bAntiCheatEnabled=(False)';
  assert.equal(parseLaunchEac(`${yes}\r\n${no}\r\nunrelated`), false);
  assert.equal(parseLaunchEac(`${no}\n${yes}`), true);
  assert.equal(parseLaunchEac(''), null);
});

test('discovery prioritizes settings, then readable Epic manifests, then Steam and caches status for 30 seconds', () => {
  const custom = 'Z:\\Rocket League', injector = 'Z:\\BakkesMod.exe';
  const executables = new Set([path.win32.join(gameFiles(custom), 'RocketLeague.exe'), path.win32.join(gameFiles(epicDir), 'Launcher.exe'),
    path.win32.join(gameFiles(steamDir), 'Launcher.exe'), injector, bakkesExe]);
  let now = 0, scans = 0;
  const launcher = new GameLauncher({ env: {}, now: () => now, exec: assert.fail, start: assert.fail, files: {
    statSync: p => ({ isFile: () => executables.has(p) }),
    readdirSync: () => { scans++; return ['broken.item', 'valid.item', 'other.json']; },
    readFileSync: p => p.endsWith('broken.item') ? '{' : p.endsWith('valid.item') ? epicItem : steamVdf
  } });
  assert.equal(launcher.discover({ rlDir: custom, bakkesExe: injector }).rlDir, custom);
  assert.equal(launcher.discover({ rlDir: custom, bakkesExe: injector }).bakkesExe, injector);
  assert.equal(scans, 1);
  assert.deepEqual(launcher.discover({ rlDir: epicDir }).command.args, epicArgs);
  assert.equal(launcher.discover().rlDir, epicDir);
  assert.deepEqual(launcher.discover().command.args, epicArgs);
  assert.equal(launcher.discover().bakkesExe, bakkesExe);
  assert.equal(scans, 3);
  executables.delete(path.win32.join(gameFiles(epicDir), 'Launcher.exe'));
  now = 29999;
  assert.equal(launcher.discover().rlDir, epicDir);
  assert.equal(scans, 3);
  now = 30000;
  assert.equal(launcher.discover().rlDir, steamDir);
  assert.deepEqual(launcher.discover().command.args, ['-noeac']);
  assert.equal(scans, 4);
});

test('configured installs use store evidence independently of game discovery', () => {
  const cases = [
    { dir: epicDir, marker: true, steamDll: true, args: epicArgs },
    { dir: epicDir, manifest: 'd:/epic library/other/../rocket league/', steamDll: true, args: epicArgs },
    { dir: steamDir, args: ['-noeac'] },
    { dir: 'C:\\Steam\\steamapps\\common\\RocketLeague', args: ['-noeac'] },
    { dir: 'Z:\\Custom Rocket League', steamDll: true, args: ['-noeac'] },
    { dir: `${steamLibrary} Backup\\Rocket League`, args: epicArgs },
    { dir: 'Z:\\Unknown Rocket League', args: epicArgs }
  ];
  for (const { dir, marker, manifest, steamDll, args } of cases) {
    const launcher = new GameLauncher({ env: {}, exec: assert.fail, start: assert.fail, files: {
      existsSync: file => marker && file === path.win32.join(dir, '.egstore'),
      statSync: file => ({ isFile: () => file === path.win32.join(gameFiles(dir), 'Launcher.exe') ||
        (steamDll && file === path.win32.join(gameFiles(dir), 'steam_api64.dll')) }),
      readdirSync: () => manifest ? ['rocketleague.item'] : [],
      readFileSync: file => file.endsWith('.item') ? JSON.stringify({ AppName: 'Sugar', InstallLocation: manifest }) : steamVdf
    } });
    assert.deepEqual(launcher.discover({ rlDir: dir }).command.args, args, dir);
  }
});

function startupFixture(t, { tasklist = () => '', onGame = () => {}, onBakkes = () => {}, eacLog = '', refreshBakkes = async () => {},
  now, sleep, wallNow } = {}) {
  const dir = temp(t), bakkesDir = path.join(dir, 'bakkes'), settings = new Settings(dir), updates = [], starts = [], events = [];
  const ffmpegPath = path.join(dir, 'ffmpeg.exe');
  settings.save({ clips: { capture: 'window', bakkesDir, rlDir: epicDir, bakkesExe, ffmpegPath } });
  fs.writeFileSync(ffmpegPath, '');
  fs.mkdirSync(bakkesDir);
  const game = path.win32.join(gameFiles(epicDir), 'Launcher.exe');
  const documents = 'C:\\Users\\DemoLab\\OneDrive\\Documents';
  const launcher = new GameLauncher({
    now, sleep, documents: () => documents,
    files: {
      statSync: file => ({ isFile: () => file === game || file === bakkesExe }),
      readdirSync: () => ['rl.item'],
      readFileSync(file) {
        if (file.endsWith('rl.item')) return epicItem;
        assert.equal(file, path.win32.join(documents, 'My Games', 'Rocket League', 'TAGame', 'Logs', 'Launch.log'));
        return eacLog;
      }
    },
    exec(file, args, opts, cb) {
      if (file === 'taskkill') {
        assert.deepEqual(args, ['/IM', 'BakkesMod.exe', '/F']);
        events.push('kill');
        return cb(null);
      }
      assert.equal(file, 'tasklist');
      assert.deepEqual(args, ['/FO', 'CSV', '/NH']);
      cb(null, tasklist(opts.signal));
    },
    start(exe, args, opts) {
      events.push(exe === game ? 'launch game' : 'start BakkesMod');
      const child = Object.assign(new EventEmitter(), { exitCode: null, signalCode: null,
        unref: () => starts.push({ exe, args, opts }), kill: assert.fail });
      const { bridge } = clipper.paths(settings.get().clips);
      if (exe === game) onGame(bridge);
      else onBakkes(bridge);
      queueMicrotask(() => child.emit('spawn'));
      return child;
    }
  });
  const item = { file: 'replay', match: { id: 'abc' }, highlight: { label: 'Goal' } };
  const clipper = new Clipper({ appDir: dir, appData: dir, dataDir: dir, videosDir: dir, settings, launcher, wallNow,
    async refreshBakkes(options) {
      events.push('update');
      await refreshBakkes(options);
    },
    resolveHighlight: () => item, window: () => null, update: (_window, value) => updates.push(value) });
  fs.mkdirSync(path.dirname(clipper.plugin), { recursive: true });
  fs.writeFileSync(clipper.plugin, 'test plugin');
  const install = clipper.installPluginFiles.bind(clipper);
  t.mock.method(clipper, 'installPluginFiles', dir => { events.push('installPlugin'); install(dir); });
  clipper.readFrames = async () => ({ replayId: 'abc', frameTimes: [] });
  return { clipper, bakkesDir, updates, starts, game, events };
}

test('Record installs before launching, waits for the bridge and then loads the replay', async t => {
  t.mock.method(recorder, 'recordingEncoder', async ffmpeg => ({ ffmpeg, encoder: 'test encoder' }));
  t.mock.method(recorder, 'checkDisk', () => {});
  const { clipper, bakkesDir, updates, starts, game, events } = startupFixture(t, {
    tasklist: () => '"BakkesMod.exe","1"',
    async refreshBakkes({ isGameRunning, onUpdate }) {
      assert.equal(await isGameRunning(), false);
      onUpdate('229');
      fs.writeFileSync(path.join(bakkesDir, 'plugins', 'DemoLabBridge.dll'), 'replaced by update');
    },
    onGame(bridge) {
      assert.equal(fs.readFileSync(path.join(bakkesDir, 'plugins', 'DemoLabBridge.dll'), 'utf8'), 'test plugin');
      assert.match(fs.readFileSync(path.join(bakkesDir, 'cfg', 'plugins.cfg'), 'utf8'), /plugin load demolabbridge/);
      writeJson(path.join(bridge.dir, 'status.json'), { plugin: 'DemoLabBridge', now: Date.now() });
    }
  });
  fs.mkdirSync(path.join(bakkesDir, 'plugins'));
  fs.writeFileSync(path.join(bakkesDir, 'plugins', 'DemoLabBridge.dll'), 'old plugin');
  assert.equal((await clipper.status()).canAutoLaunch, true);
  clipper.settings.save({ clips: { muteOutput: 'headset' } });
  t.mock.method(recorder, 'findHelper', () => 'rl-helper.exe');
  t.mock.method(recorder, 'holdHelper', async (_exe, args) => {
    if (args[0] === 'bury') return { close() {} };
    assert.deepEqual(args, ['mute', 'headset']);
    events.push('mute headset');
    return { close() { events.push('restore headset'); } };
  });
  const load = t.mock.method(clipper, 'loadReplay', async bridge => {
    assert.equal(bridge.readStatus().plugin, 'DemoLabBridge');
  });
  t.mock.method(clipper, 'viewAndSeek', async () => {});
  t.mock.method(clipper, 'recordHighlight', async () => { events.push('capture'); });
  assert.deepEqual(clipper.record([{}]), { count: 1 });
  await clipper.job.done;
  await clipper.closing;
  const options = { detached: true, stdio: 'ignore', windowsHide: false };
  assert.deepEqual(starts, [
    { exe: bakkesExe, args: [], opts: { ...options, cwd: path.win32.dirname(bakkesExe) } },
    { exe: game, args: windowedEpicArgs, opts: { ...options, cwd: gameFiles(epicDir) } }
  ]);
  assert.deepEqual(events, ['mute headset', 'kill', 'update', 'installPlugin', 'start BakkesMod', 'launch game', 'capture', 'restore headset']);
  assert.equal(load.mock.callCount(), 1);
  assert.deepEqual(updates.slice(1, 5).map(u => u.step), [
    'Starting Rocket League (no anti-cheat)…', 'Updating BakkesMod to 229…', 'Starting Rocket League (no anti-cheat)…', 'Loading replay'
  ]);
  assert.equal(updates.at(-1).state, 'done');
});

for (const [message, encoders, state] of [
  ['Screen capture failed: [vost#0:0/h264_amf @ 0] Task finished with error code: -1313558101', ['h264_amf', 'libx264', 'libx264'], 'done'],
  ['Replay paused or not visible', ['h264_amf'], 'error']
]) {
  test('a failing graphics card encoder is replaced for the rest of the job, other errors stop it: ' + state, async t => {
    t.mock.method(recorder, 'recordingEncoder', async ffmpeg => ({ ffmpeg, encoder: 'h264_amf' }));
    t.mock.method(recorder, 'checkDisk', () => {});
    const { clipper, updates } = startupFixture(t), used = [];
    clipper.ensurePlugin = clipper.loadReplay = async () => {};
    const seek = t.mock.method(clipper, 'viewAndSeek', async () => {});
    clipper.recordHighlight = async ({ encoder }) => { used.push(encoder); if (encoder === 'h264_amf') throw new Error(message); };
    clipper.record([{}, {}]);
    await clipper.job.done; await clipper.closing;
    assert.deepEqual(used, encoders);
    assert.equal(seek.mock.callCount(), encoders.length);
    assert.equal(updates.at(-1).state, state);
  });
}

test('In game refuses an existing game with anti-cheat enabled', async t => {
  const { clipper, events } = startupFixture(t, {
    tasklist: () => '"RocketLeague.exe","1"',
    eacLog: 'EAC: bAntiCheatEnabled=(False)\nEAC: bAntiCheatEnabled=(True)'
  });
  clipper.loadReplay = assert.fail;
  await assert.rejects(clipper.watchInGame('abc', 'Goal'), /Rocket League is running with anti-cheat/);
  assert.deepEqual(events, []);
});

test('In game restarts BakkesMod and waits up to 60 seconds for an existing no-EAC game', async t => {
  let now = 0, bridge, readyAt = Infinity;
  const { clipper, events, updates } = startupFixture(t, {
    tasklist: () => '"RocketLeague.exe","1"',
    eacLog: 'EAC: bAntiCheatEnabled=(True)\nEAC: bAntiCheatEnabled=(False)',
    onBakkes: value => { bridge = value; },
    now: () => now, wallNow: () => 1000000 + now,
    async sleep(ms) {
      now += ms;
      if (now === readyAt) writeJson(path.join(bridge.dir, 'status.json'), { plugin: 'DemoLabBridge', now: 1000000 + now });
    }
  });
  clipper.loadReplay = async () => { assert.ok(now < 60000); };
  clipper.viewAndSeek = async () => {};
  await assert.rejects(clipper.watchInGame('abc', 'Goal'), /Octane Lab plugin did not answer/);
  assert.equal(now, 60000);
  assert.deepEqual(events, ['kill', 'installPlugin', 'start BakkesMod']);
  assert.equal(updates[0].step, 'Restarting BakkesMod…');
  now = 0;
  readyAt = 59000;
  assert.equal(await clipper.watchInGame('abc', 'Goal'), true);
  assert.equal(now, 59000);
});

test('An updater failure logs a warning and still starts the game', async t => {
  const { clipper, events, updates } = startupFixture(t, {
    async refreshBakkes() { throw new Error('update unavailable'); },
    onGame(bridge) {
      writeJson(path.join(bridge.dir, 'status.json'), { plugin: 'DemoLabBridge', now: Date.now() });
    }
  });
  clipper.loadReplay = async () => {};
  clipper.viewAndSeek = async () => {};
  assert.equal(await clipper.watchInGame('abc', 'Goal'), true);
  assert.deepEqual(events, ['kill', 'update', 'installPlugin', 'start BakkesMod', 'launch game']);
  assert.ok(updates.some(value => value.log === 'Warning: BakkesMod update failed: update unavailable'));
});

test('Record joins a cancelled watch startup with its own signal', async t => {
  t.mock.method(recorder, 'recordingEncoder', async ffmpeg => ({ ffmpeg, encoder: 'test encoder' }));
  t.mock.method(recorder, 'checkDisk', () => {});
  const polling = Promise.withResolvers(), pluginReady = Promise.withResolvers(), recordWaiting = Promise.withResolvers();
  let bridge, checks = 0;
  const { clipper, updates, starts } = startupFixture(t, {
    now: () => 1234,
    tasklist() { checks++; return '"BakkesMod.exe","1"'; },
    onGame(value) { bridge = value; },
    sleep() { polling.resolve(); return pluginReady.promise; }
  });
  const update = clipper.update;
  t.mock.method(clipper, 'update', (window, value) => {
    update(window, value);
    if (clipper.job && value.step.startsWith('Starting Rocket League')) recordWaiting.resolve();
  });
  const load = t.mock.method(clipper, 'loadReplay', async () => {});
  t.mock.method(clipper, 'viewAndSeek', async () => {});
  t.mock.method(clipper, 'recordHighlight', async () => {});
  const initial = await clipper.status();
  assert.equal(checks, 1);
  assert.equal(initial.bakkesExe, bakkesExe);
  assert.equal(initial.bakkesRunning, true);
  assert.equal(initial.rlRunning, false);
  assert.equal(initial.canAutoLaunch, true);

  const watch = clipper.watchInGame('abc', 'Goal');
  await polling.promise;
  assert.equal(clipper.startup.startedAt, 1234);
  assert.throws(() => clipper.record([{}]), /A replay is already being opened/);
  clipper.cancelRecord();
  await assert.rejects(watch, { name: 'AbortError' });
  const pending = await clipper.status();
  assert.equal(pending.recording, false);
  assert.equal(pending.busy, true);
  assert.equal(pending.canAutoLaunch, false);

  assert.deepEqual(clipper.record([{}]), { count: 1 });
  const finished = clipper.job.done;
  await recordWaiting.promise;
  assert.equal((await clipper.status()).recording, true);
  assert.throws(() => clipper.record([{}]), /A recording job is already running/);
  assert.equal(load.mock.callCount(), 0);
  writeJson(path.join(bridge.dir, 'status.json'), { plugin: 'DemoLabBridge', now: Date.now() });
  pluginReady.resolve();
  await finished;
  assert.deepEqual(starts.map(s => s.args), [[], windowedEpicArgs]);
  assert.equal(load.mock.callCount(), 1);
  assert.equal(updates.at(-1).state, 'done');
  assert.equal((await clipper.status()).busy, false);
});

test('startup tolerates empty handoff snapshots after Launcher.exe exits', async () => {
  const snapshots = ['"Launcher.exe","1"', '', '', '"RocketLeague.exe","2"'];
  let now = 0, checks = 0, alive = false;
  const launcher = new GameLauncher({ now: () => now,
    exec: (_file, _args, _opts, cb) => cb(null, snapshots[checks++]),
    sleep: async ms => { now += ms; alive = checks === snapshots.length; }
  });
  await launcher.waitForPlugin(() => alive, now);
  assert.equal(checks, 4);
});

test('startup reports a missing process at 30 seconds or as soon as a seen game disappears', async () => {
  for (const [first, elapsed] of [['', 30000], ['"RocketLeague.exe","1"', 1000], ['"RocketLeague_EAC.exe","1"', 1000]]) {
    let now = 0;
    const launcher = new GameLauncher({ now: () => now,
      exec: (_file, _args, _opts, cb) => cb(null, now === 0 ? first : ''),
      sleep: async ms => { now += ms; }
    });
    await assert.rejects(launcher.waitForPlugin(() => false, now), /Rocket League closed during startup/);
    assert.equal(now, elapsed);
  }
});

test('a retrying watch shares the original startup timeout and clears busy after failure', async t => {
  const firstPoll = Promise.withResolvers(), release = Promise.withResolvers(), retryWaiting = Promise.withResolvers();
  let now = 0, spawned = false;
  const { clipper, starts } = startupFixture(t, {
    now: () => now,
    tasklist: () => !spawned ? '"BakkesMod.exe","1"' : now === 0 ? '"Launcher.exe","2"' : '',
    onGame() { spawned = true; },
    async sleep() {
      if (now === 0) {
        firstPoll.resolve();
        await release.promise;
        now = 31000;
      } else {
        now = 180000;
      }
    }
  });
  clipper.loadReplay = assert.fail;
  const first = clipper.watchInGame('abc', 'Goal');
  await firstPoll.promise;
  clipper.cancelRecord();
  await assert.rejects(first, { name: 'AbortError' });
  t.mock.method(clipper, 'update', (_window, value) => {
    if (value.step.startsWith('Starting Rocket League')) retryWaiting.resolve();
  });
  const retry = clipper.watchInGame('abc', 'Goal');
  await retryWaiting.promise;
  release.resolve();
  await assert.rejects(retry, /Rocket League started but the Octane Lab plugin did not answer/);
  assert.equal(now, 180000);
  assert.equal(starts.length, 2);
  assert.equal(clipper.startup, null);
  assert.equal((await clipper.status()).busy, false);
});

test('BakkesMod reports elevation errors from both synchronous and asynchronous spawn failures', async () => {
  const message = 'BakkesMod needs to run as administrator: start BakkesMod yourself once, then press Record again.';
  for (const code of ['EACCES', 'EPERM', 'EINVAL', 'ENOENT']) {
    const error = Object.assign(new Error('spawn failed'), { code });
    for (const asyncError of [false, true]) {
      const launcher = new GameLauncher({ start() {
        if (!asyncError) throw error;
        const child = Object.assign(new EventEmitter(), { unref() {} });
        queueMicrotask(() => child.emit('error', error));
        return child;
      } });
      await assert.rejects(launcher.launchBakkes(bakkesExe), code === 'ENOENT' ? error : { message });
    }
  }
});

test('Record uses the montage lock when rejecting a busy request', async t => {
  const { clipper } = startupFixture(t);
  t.mock.method(clipper.index, 'list', () => {
    assert.equal(clipper.busyReason(), 'A montage is already running');
    assert.throws(() => clipper.record([{}]), /A montage is already running/);
    return [];
  });
  await assert.rejects(createMontage(clipper, []), /Choose at least two available clips/);
  assert.equal((await clipper.status()).busy, false);
});

test('replay load retries silent intro-screen misses within the original 90 seconds', async () => {
  const clipper = new Clipper({ appDir: '.', dataDir: '.' }), timeouts = [];
  const signal = new AbortController().signal;
  let writes = 0;
  const bridge = {
    writeCommand(op, fields) { assert.deepEqual([op, fields], ['load', { path: 'replay' }]); return ++writes; },
    async waitFor(predicate, opts) {
      assert.equal(opts.signal, signal);
      timeouts.push(opts.timeoutMs);
      const status = { plugin: 'DemoLabBridge', now: Date.now(), inReplay: true, seq: writes };
      assert.equal(predicate({ ...status, replayId: 'wrong' }), false);
      assert.equal(predicate({ ...status, replayId: 'abc', seq: writes - 1 }), false);
      if (writes < 3) throw new Error(opts.timeoutMessage);
      assert.equal(predicate({ ...status, replayId: 'abc' }), true);
    }
  };
  await clipper.loadReplay(bridge, 'replay', 'ABC', signal, false);
  assert.equal(writes, 3);
  for (const [i, deadline] of [25000, 50000, 90000].entries()) {
    assert.ok(timeouts[i] <= deadline && timeouts[i] > deadline - 1000);
  }
});

test('waits for playback, seeks with replay-world preroll, then focuses the player', async () => {
  const clipper = new Clipper({ appDir: '.', dataDir: '.' }), sent = [];
  const state = { plugin: 'DemoLabBridge', inReplay: true, replayId: 'abc', now: Date.now() };
  let calls = 0;
  const bridge = {
    async send(op, fields) { sent.push({ op, ...fields }); return { seq: sent.length }; },
    async waitFor(predicate) {
      calls++;
      if (calls === 1) { // playback must be advancing before the seek
        assert.equal(predicate({ ...state, frame: 40 }), false);
        assert.equal(predicate({ ...state, frame: 40 }), false);
        assert.equal(predicate({ ...state, frame: 41 }), true);
      } else if (calls === 2) {
        assert.equal(predicate({ ...state, frame: 100 }), false); // still playing from before the jump
        assert.equal(predicate({ ...state, frame: 0 }), true);    // landed a few frames early
      } else { // the seek drops the camera: focus is set after landing
        assert.equal(predicate({ ...state, seq: 2, focusName: 'Other' }), false);
        assert.equal(predicate({ ...state, seq: 1, focusName: 'Player' }), false);
        assert.equal(predicate({ ...state, seq: 2, focusName: 'player' }), true);
        return { ...state, frame: 9 };
      }
    }
  };
  const landed = await clipper.viewAndSeek(bridge, 'ABC', [12, 13, 14, 15], { highlight: { start: 14.5 }, player: 'Player' },
    { camera: '', showNames: true, preroll: 1 }, new AbortController().signal);
  assert.equal(landed.frame, 9);
  assert.deepEqual(sent, [{ op: 'seek', frame: 2 }, { op: 'view', camera: '', focus: 'Player', hud: false, matchInfo: false, names: true, slomo: 1 }]);
});

test('a dropped seek is sent again', async () => {
  const clipper = new Clipper({ appDir: '.', dataDir: '.' }), sent = [];
  let calls = 0;
  const bridge = {
    async send(op, fields) { sent.push({ op, ...fields }); return { seq: sent.length }; },
    async waitFor() {
      calls++;
      if (calls === 2) throw new Error('seek'); // first seek ignored
      return { frame: 2 };
    }
  };
  await clipper.viewAndSeek(bridge, 'ABC', [12, 13, 14, 15], { highlight: { start: 14.5 }, player: 'Player' },
    { camera: '', showNames: false, preroll: 1 }, new AbortController().signal);
  assert.deepEqual(sent.filter(x => x.op === 'seek'), [{ op: 'seek', frame: 2 }, { op: 'seek', frame: 2 }]);
});

test('preload forwards clipping arguments and recordUpdate payloads', async () => {
  let api;
  const listeners = new Map();
  const ipcRenderer = {
    invoke: async (channel, ...args) => ({ ok: true, value: { channel, args } }),
    on: (channel, cb) => listeners.set(channel, cb),
    removeListener: (channel, cb) => { assert.equal(cb, listeners.get(channel)); listeners.delete(channel); }
  };
  vm.runInNewContext(fs.readFileSync(path.join(__dirname, '../src/preload.js'), 'utf8'), { require: () => ({
    contextBridge: { exposeInMainWorld: (_name, value) => { api = value; } }, ipcRenderer
  }) });
  for (const [method, args] of Object.entries({
    clipStatus: [], installPlugin: [], record: [[{ matchId: 'match', highlightId: 'goal-4' }], { fps: 30 }],
    cancelRecord: [], listClips: [], deleteClip: ['clip'], watchInGame: ['match', 'goal-4'], openPath: ['clip.mp4'],
    montage: [['a', 'b'], 'Mix', { mb: 10 }]
  })) assert.deepEqual(await api[method](...args), { channel: `rl:${method}`, args });
  for (const [method, channel] of [['onRecord', 'rl:recordUpdate'], ['onMontage', 'rl:montageUpdate']]) {
    let update;
    const off = api[method](payload => { update = payload; });
    const payload = { progress: 0.5 };
    listeners.get(channel)({}, payload);
    assert.equal(update, payload);
    off();
    assert.equal(listeners.has(channel), false);
  }
});

test('closeGame force-closes the game at once and waits for it to go', async () => {
  const { GameLauncher } = require('../src/lib/clips/launch');
  const calls = []; let running = 3;
  const exec = (cmd, args, opts, cb) => {
    calls.push([cmd, ...args].join(' '));
    if (cmd === 'tasklist') cb(null, running-- > 0 ? '"RocketLeague.exe","1","Console","1","1 K"\n' : '');
    else cb(null, '');
  };
  const launcher = new GameLauncher({ exec, sleep: async () => {} });
  assert.equal(await launcher.closeGame(), true);
  assert.deepEqual(calls.filter(c => c.startsWith('taskkill')), ['taskkill /IM RocketLeague.exe /F']);
  running = 0;
  assert.equal(await launcher.closeGame(), false);
});

test('background capture launches the game windowed at the clip size and records the game window', () => {
  const { windowArgs } = require('../src/lib/clips/launch'), { sourceInput } = require('../src/lib/clips/recorder');
  assert.deepEqual(windowArgs('window', '1920x1080'), ['-windowed', '-ResX=1920', '-ResY=1080']);
  assert.deepEqual(windowArgs('screen', '1920x1080'), []);
  assert.deepEqual(chooseLaunchCommand('C:\RL', () => true, 'epic', windowArgs('window', '1280x720')).args,
    ['-noeac', '-EpicPortal', '-epicapp=Sugar', '-epicenv=Prod', '-windowed', '-ResX=1280', '-ResY=720']);
  assert.match(sourceInput({ capture: 'window' }, 60).join(' '), /^-f lavfi -i gfxcapture=window_exe=\(\?i\)\^rocketleague:window_title=.*capture_cursor=0:width=-2:height=-2:max_framerate=60$/);
  assert.match(sourceInput({ capture: 'screen', outputIdx: 1 }, 30).join(' '), /ddagrab=output_idx=1:framerate=30/);
});

test('game sound uses the active Rocket League endpoint and reports missing sessions', async () => {
  const device = '{0.0.0.00000000}.{b}';
  assert.equal(await recorder.gameDevice('rl-helper.exe', { run: (exe, args, options, callback) => {
    assert.deepEqual(args, ['game-device', 'RocketLeague.exe']);
    callback(null, `${device}\r\n`);
  } }), device);
  await assert.rejects(recorder.gameDevice('rl-helper.exe', { run: (exe, args, options, callback) => {
    callback(new Error('exit 1'), '', 'No active game audio session.\r\n');
  } }), /No active game audio session/);
});

test('holdHelper resolves when the helper is ready and closes its stdin to undo', async () => {
  const fake = () => {
    const proc = new EventEmitter();
    proc.stderr = new EventEmitter();
    proc.stdin = Object.assign(new EventEmitter(), { end() { proc.ended = true; } });
    proc.kill = () => { proc.killed = true; };
    return proc;
  };
  let proc;
  const held = recorder.holdHelper('rl-helper.exe', ['mute', '-'], { start: (exe, args) => (proc = fake(), proc.args = args, proc) });
  proc.stderr.emit('data', 'muted\r\n');
  (await held).close();
  assert.deepEqual(proc.args, ['mute', '-']);
  assert.equal(proc.ended, true);
  const failing = recorder.holdHelper('rl-helper.exe', ['bury', 'RocketLeague.exe'], { start: () => (proc = fake()) });
  proc.stderr.emit('data', 'error mute 0x80070005\n');
  proc.emit('close', 1);
  await assert.rejects(failing, /rl-helper bury: error mute 0x80070005/);
});

test('existing behind-window settings migrate once and explicit window capture persists', t => {
  const dir = temp(t);
  writeJson(path.join(dir, 'settings.json'), { clips: { capture: 'window', hideGame: true } });
  const settings = new Settings(dir);
  assert.equal(settings.get().clips.capture, 'isolated');
  settings.save({ clips: { capture: 'window' } });
  assert.equal(new Settings(dir).get().clips.capture, 'window');
});

test('Epic v2 uses the last complete Sugar install and detects incompatible game builds before updating', async t => {
  const entry = { dir: epicDir, artifactId: 'Sugar', version: 'hotfix', complete: true };
  const launcher = new GameLauncher({ env: { LOCALAPPDATA: 'C:\\Apps' }, files: {
    readFileSync: () => [JSON.stringify({ ...entry, version: 'old' }), JSON.stringify(entry), '{'].join('\n')
  } });
  assert.deepEqual(launcher.epicInstall(), entry);
  const dir = temp(t);
  fs.writeFileSync(path.join(dir, 'version.txt'), '231');
  await assert.rejects(updateBakkes({ bakkesDir: dir, isGameRunning: async () => false, epicBuild: entry.version,
    onUpdate: assert.fail }, { fetch: async () => ({ ok: true, json: async () => ({
      gameinfo: { egsbuildids: 'a,b' }, update_required: false
    }) }) }), { code: 'UNSUPPORTED_BUILD' });
});

test('hidden recording requires its own pipe and never selects a desktop grabber', () => {
  assert.throws(() => recorder.sourceInput({ capture: 'isolated' }, 60), /unavailable/);
  const video = { desktop: 'DemoLab-' + 'a'.repeat(32), size: '1920x1080', format: 'rgba' };
  const input = recorder.sourceInput({ capture: 'isolated', video }, 60);
  assert.equal(input.at(-1), '\\\\.\\pipe\\' + video.desktop);
  assert.ok(input.includes('rawvideo'));
  assert.doesNotMatch(input.join(' '), /ddagrab|gfxcapture/);
});

for (const mode of ['busy', 'missing', 'wrong desktop', 'cancel', 'success']) {
  test('hidden desktop lifecycle — ' + mode, async t => {
    const { clipper, starts, events, updates, game } = startupFixture(t, {
      tasklist: () => mode === 'busy' ? '"RocketLeague.exe","50"' : ''
    });
    clipper.settings.save({ clips: { capture: 'isolated', gameAudio: false, closeGame: true } });
    t.mock.method(recorder, 'checkDisk', () => {});
    t.mock.method(recorder, 'recordingEncoder', async ffmpeg => ({ ffmpeg, encoder: 'libx264' }));
    t.mock.method(recorder, 'findHelper', () => mode === 'missing' ? null : 'helper');
    t.mock.method(clipper.launcher, 'closeGame', assert.fail);
    t.mock.method(recorder, 'holdHelper', async (_exe, args) => {
      const [op, desktop, ...command] = args;
      assert.equal(op, 'desktop');
      assert.match(desktop, /^DemoLab-[a-f0-9]{32}$/);
      assert.deepEqual(command, [bakkesExe, game, ...windowedEpicArgs]);
      const { bridge } = clipper.paths(clipper.settings.get().clips);
      if (mode === 'cancel') clipper.cancelRecord();
      else writeJson(path.join(bridge.dir, 'status.json'), { plugin: 'DemoLabBridge', now: Date.now(),
        video: { desktop: mode === 'wrong desktop' ? 'Default' : desktop, format: 'rgba', size: '1920x1080' } });
      return { close() { events.push('host closed'); } };
    });
    t.mock.method(clipper, 'loadReplay', async () => {});
    t.mock.method(clipper, 'viewAndSeek', async () => {});
    t.mock.method(clipper, 'recordHighlight', async ({ c }) => {
      assert.match(c.video.desktop, /^DemoLab-/);
      events.push('record');
    });
    clipper.record([{}]);
    await clipper.job.done;
    await clipper.closing;
    assert.deepEqual(starts, []);
    assert.equal(updates.at(-1).state, mode === 'success' ? 'done' : mode === 'cancel' ? 'cancelled' : 'error');
    assert.equal(events.includes('record'), mode === 'success');
    assert.equal(events.includes('host closed'), !['missing', 'busy'].includes(mode));
    assert.equal(events.includes('kill'), false);
  });
}

test('Epic v2 history arguments preserve disabled options and unrelated launcher updates', t => {
  const { EpicLauncher } = require('../src/lib/clips/epic');
  const dir = temp(t), epic = new EpicLauncher({ env: { LOCALAPPDATA: dir } });
  const app = epic.app({ artifactId: 'Sugar', namespace: 'ns', itemId: 'item', version: 'v1' });
  assert.equal(app.key, 'ns:item:Sugar');
  assert.match(app.uri, /ns%3Aitem%3ASugar\?action=launch&silent=true$/);
  const file = path.join(dir, 'com.epicgames.eglv2', 'settings', 'game-settings.json');
  const previous = { additionalCommandsEnabled: false, additionalCommands: '-saved', autoUpdate: false };
  writeJson(file, { games: { [app.key]: previous } });
  const restore = epic.prepare(app);
  const settings = JSON.parse(fs.readFileSync(file, 'utf8'));
  assert.equal(settings.games[app.key].additionalCommands, '-noeac');
  assert.equal(settings.games[app.key].additionalCommandsEnabled, true);
  settings.cloudSaves = { other: true };
  writeJson(file, settings);
  restore();
  assert.deepEqual(JSON.parse(fs.readFileSync(file, 'utf8')), { games: { [app.key]: previous }, cloudSaves: { other: true } });
});

test('legacy Epic settings are restored byte for byte', t => {
  const { EpicLauncher, epicIniPath } = require('../src/lib/clips/epic');
  const env = { LOCALAPPDATA: temp(t) }, file = epicIniPath(env);
  const key = 'ns:item:Sugar', original = '[user_Settings]\r\n' + key + '_AdditionalCommands=-existing\r\n';
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, original);
  const restore = new EpicLauncher({ env }).prepare({ key });
  assert.match(fs.readFileSync(file, 'utf8'), /-existing -noeac/);
  restore();
  assert.equal(fs.readFileSync(file, 'utf8'), original);
});

for (const mode of ['success', 'Epic open', 'Epic returned', 'startup failed', 'wrong desktop', 'cancel', 'quit', 'lost desktop']) {
  test('Match History always uses a private desktop | ' + mode, async t => {
    const { clipper, starts, events, updates } = startupFixture(t, { sleep: async () => {} });
    clipper.settings.save({ clips: { capture: 'screen', muteGame: false } });
    clipper.historyUpdate = event => updates.push(event);
    const uri = 'com.epicgames.launcher://apps/ns%3Aitem%3ASugar?action=launch&silent=true';
    clipper.epic = {
      app: () => ({ key: 'ns:item:Sugar', uri }), executable: () => 'EpicGamesLauncher.exe',
      pids: async () => mode === 'success' ? [] : ['42'],
      async close(ids) { assert.deepEqual(ids, ['42']); events.push('close Epic'); },
      async reopen(exe) { assert.equal(exe, 'EpicGamesLauncher.exe'); events.push('reopen Epic'); },
      running: async () => mode === 'Epic returned',
      prepare() { events.push('options'); return () => events.push('restore'); }
    };
    const { bridge } = clipper.paths(clipper.settings.get().clips);
    const status = { plugin: 'DemoLabBridge', now: Date.now(), history: { state: 'done', saved: 1, skipped: 2, failed: 0 } };
    t.mock.method(recorder, 'findHelper', () => 'rl-helper.exe');
    t.mock.method(clipper.launcher, 'closeGame', assert.fail);
    t.mock.method(recorder, 'holdHelper', async (_helper, args) => {
      const [op, desktop, ...command] = args;
      assert.equal(op, 'desktop');
      assert.match(desktop, /^DemoLab-History-[0-9a-f]{32}$/);
      assert.deepEqual(command, [bakkesExe, 'EpicGamesLauncher.exe', uri]);
      events.push('desktop');
      if (mode === 'startup failed') throw new Error('helper failed');
      status.desktop = mode === 'wrong desktop' ? 'Default' : desktop;
      if (mode === 'cancel') clipper.cancelHistory();
      else if (mode === 'quit') setImmediate(() => clipper.stop());
      else writeJson(path.join(bridge.dir, 'status.json'), status);
      return { close: async () => { events.push('closed'); } };
    });
    t.mock.method(Bridge.prototype, 'send', async (op, fields) => {
      assert.equal(op, 'history');
      assert.equal(fields.desktop, status.desktop);
      events.push('request');
      if (mode === 'lost desktop') writeJson(path.join(bridge.dir, 'status.json'), { ...status, desktop: 'Default' });
      return status;
    });
    const success = ['success', 'Epic open'].includes(mode);
    if (success) assert.equal((await clipper.scanHistory()).saved, 1);
    else await assert.rejects(clipper.scanHistory(), ({
      'Epic returned': /Epic reopened/, 'wrong desktop': /different desktop/, 'startup failed': /helper failed/,
      cancel: /abort/i, quit: /abort/i, 'lost desktop': /Lost the hidden/
    })[mode]);
    assert.deepEqual(starts, []);
    assert.equal(clipper.history, null);
    assert.equal(events.includes('request'), success || mode === 'lost desktop');
    assert.equal(events.includes('kill'), false);
    if (mode === 'success') assert.equal(events.includes('close Epic') || events.includes('reopen Epic'), false);
    else {
      assert.equal(events.pop(), 'reopen Epic');
      assert.ok(events.includes('close Epic'));
      if (events.includes('options')) assert.ok(events.indexOf('close Epic') < events.indexOf('options'));
    }
    if (mode === 'Epic returned') assert.equal(events.includes('options'), false);
    else if (mode === 'startup failed') assert.deepEqual(events.slice(-2), ['desktop', 'restore']);
    else assert.deepEqual(events.slice(-2), ['closed', 'restore']);
    assert.equal(updates.at(-1).state, success ? 'done' : ['quit', 'cancel'].includes(mode) ? 'cancelled' : 'error');
  });
}

test('a game that closes while starting ends the wait, but one missed check or a slow tasklist does not', async t => {
  let now = 0;
  const { clipper } = startupFixture(t, { now: () => now });
  const check = clipper.watchStartup({});
  const tick = async result => {
    clipper.launcher.processes = async () => { if (result === 'timeout') throw new Error('tasklist'); return { rlRunning: result }; };
    now += 1000; check(); await new Promise(setImmediate);
  };
  for (const running of [false, false, false, false, true, false, false, 'timeout', true, false, false, false]) await tick(running);
  assert.throws(check, /Rocket League closed while it was starting/);
});

test('the BakkesMod plugin works with Visual C++ runtimes older than 14.40', () => {
  // A mutex that never calls this import crashes the game there: see build.cmd.
  assert.ok(fs.readFileSync(path.join(__dirname, '../vendor/bakkes/DemoLabBridge.dll')).includes('_Mtx_init_in_situ'));
});

test('a failed download marks the step that failed, not the clean-up after it', () => {
  const vm = require('node:vm'), context = vm.createContext({ errText: String });
  vm.runInContext(fs.readFileSync(path.join(__dirname, '../src/renderer/download.js'), 'utf8') + '\npaintGet = () => {};', context);
  const failedAt = (steps, cleanup) => {
    vm.runInContext("Object.assign(D, { state: 'running', step: 0, reached: 0 })", context);
    for (const step of steps) context.historyUpdate({ state: 'running', step });
    context.historyUpdate({ state: 'error', error: 'x', cleanup });
    return vm.runInContext('D.step', context);
  };
  const start = 'Starting Epic and Rocket League on a hidden desktop', restore = 'Restoring Epic Games Launcher';
  assert.equal(failedAt([start, restore], false), 1);
  assert.equal(failedAt([start, 'Reading Match History', 'Saving replays (1/2)', restore], false), 3);
  assert.equal(failedAt([start, restore], true), 4);
});

test('Epic shutdown targets only the original launcher in this session and handles tray mode', async () => {
  const { EpicLauncher } = require('../src/lib/clips/epic');
  const kills = [];
  const epic = new EpicLauncher({ sleep: async () => {}, exec(exe, args, opts, cb) {
    assert.equal(opts.windowsHide, true);
    if (exe === 'taskkill') { kills.push(args); cb(null); return; }
    const rows = [
      ['DemoLab.exe', process.pid, 1], ['EpicGamesLauncher.exe', 51, 2], ['RocketLeague.exe', 52, 1],
      ['EpicGamesLauncher.exe', kills.length === 2 ? 54 : 53, 1]
    ];
    cb(null, rows.map(([name, id, session]) => '"' + name + '","' + id + '","Console","' + session + '","0"').join('\r\n'));
  } });
  const ids = await epic.pids();
  assert.deepEqual(ids, ['53']);
  await epic.close(ids);
  const target = ['/PID', '53', '/FI', 'IMAGENAME eq EpicGamesLauncher.exe'];
  assert.deepEqual(kills, [target, [...target, '/F']]);
  assert.equal(await epic.running(), true);
});

test('Epic reopens in the tray without launching a game or duplicating a running launcher', async () => {
  const { EpicLauncher } = require('../src/lib/clips/epic');
  const calls = [];
  const epic = new EpicLauncher({ start(exe, args, opts) {
    calls.push({ exe, args, opts });
    const child = Object.assign(new EventEmitter(), { unref() {} });
    queueMicrotask(() => child.emit('spawn'));
    return child;
  } });
  epic.running = async () => calls.length > 0;
  await epic.reopen('EpicGamesLauncher.exe', { v2: true });
  await epic.reopen('EpicGamesLauncher.exe', { v2: true });
  assert.deepEqual(calls, [{ exe: 'EpicGamesLauncher.exe', args: ['-autostart'],
    opts: { detached: true, stdio: 'ignore', windowsHide: true } }]);
});

test('incompatible Match History builds leave the existing launcher alone', async t => {
  const { clipper } = startupFixture(t, { refreshBakkes: async () => {
    throw Object.assign(new Error('unsupported'), { code: 'UNSUPPORTED_BUILD' });
  } });
  clipper.epic = { app: () => ({}), executable: () => 'EpicGamesLauncher.exe', pids: assert.fail, close: assert.fail };
  t.mock.method(recorder, 'findHelper', () => 'helper');
  await assert.rejects(clipper.scanHistory(), /unsupported/);
});

test('the installed Epic build is published for BakkesMod and removed without touching a Legendary install', t => {
  const { GameLauncher } = require('../src/lib/clips/launch');
  const dir = temp(t), launcher = new GameLauncher({ env: { USERPROFILE: dir } });
  const file = path.join(dir, '.config', 'legendary', 'installed.json');
  launcher.epicInstall = () => ({ version: '++Prime+1', dir: 'C:\\RL' });
  launcher.publishEpicBuild();
  assert.equal(JSON.parse(fs.readFileSync(file, 'utf8')).Sugar.version, '++Prime+1');
  launcher.clearEpicBuild();
  assert.equal(fs.existsSync(path.dirname(file)), false);
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, '{"Sugar":{"version":"own"}}');
  launcher.publishEpicBuild();
  launcher.clearEpicBuild();
  assert.equal(fs.readFileSync(file, 'utf8'), '{"Sugar":{"version":"own"}}');
});

test('waitGameClosed waits for a terminated game to disappear', async () => {
  const { GameLauncher } = require('../src/lib/clips/launch');
  let checks = 0;
  const launcher = new GameLauncher({ sleep: async () => {} });
  launcher.processes = async () => ({ rlRunning: ++checks < 4 });
  await launcher.waitGameClosed();
  assert.equal(checks, 4);
});
