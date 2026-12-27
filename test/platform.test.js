'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const vm = require('node:vm');
const { createRequire } = require('node:module');
const { documentsDir, replayDirs, rrrocketPath } = require('../src/lib/paths');
const { Settings } = require('../src/lib/settings');
const { Store, LRU, needsParse } = require('../src/lib/store');
const { parseReplay, headerSummary, runParser } = require('../src/lib/parseWorker');
const { EventEmitter } = require('node:events');
const ID = 'A'.repeat(32), ID2 = 'B'.repeat(32);
function temp(t) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'rl-platform-test-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true })); return dir;
}
function model(id = ID) {
  return { v: 1, id, date: '2026-11-17T12:00:00Z', map: 'Test', duration: 300, score: [1, 0],
    players: [{ id: 'epic:me', name: 'Me', platform: 'Epic', bot: false }], tracks: { t: [1] } };
}
const parsed = m => ({ id: m.id, modelV: m.v, summary: headerSummary(m), model: m });
test('registry Documents parsing expands env variables and checks Steam, Epic and extra folders', () => {
  const env = { USERPROFILE: 'C:\\Users\\test', OneDrive: 'D:\\OneDrive' }; let queried = false;
  const exec = (command, args, options) => {
    assert.equal(command, 'reg'); assert.equal(args[0], 'query'); assert.equal(args.at(-1), 'Personal');
    assert.equal(options.windowsHide, true); queried = true;
    return '\r\nHKEY_CURRENT_USER\\example\r\n    Personal    REG_EXPAND_SZ    %onedrive%\\Documents\r\n';
  };
  assert.equal(documentsDir({ exec, env }), 'D:\\OneDrive\\Documents');
  const checked = [];
  const dirs = replayDirs({ replayDirs: ['F:\\Extras', 'F:\\Extras', 'F:\\Missing'] }, {
    exec, env, exists: dir => { checked.push(dir); return !dir.endsWith('Missing') && !dir.endsWith('Demos'); }
  });
  assert.equal(queried, true);
  assert.ok(checked.some(d => d.endsWith('TAGame\\Demos')));
  assert.deepEqual(dirs, ['D:\\OneDrive\\Documents\\My Games\\Rocket League\\TAGame\\DemosEpic', 'F:\\Extras']);
});
test('Documents falls back on failed or malformed registry output; REG_SZ accepts spaces', () => {
  const env = { USERPROFILE: 'C:\\Users\\test' };
  assert.equal(documentsDir({ env, exec: () => { throw new Error('missing'); } }), 'C:\\Users\\test\\Documents');
  assert.equal(documentsDir({ env, exec: () => 'unrelated' }), 'C:\\Users\\test\\Documents');
  assert.equal(documentsDir({ env, exec: () => '  Personal REG_SZ D:\\My Documents\r\n' }), 'D:\\My Documents');
});
test('parser resolution supports development and asar-free packaged app directories', () => {
  const appDir = path.resolve('dev'), resourcesPath = path.resolve('resources');
  const packaged = path.join(resourcesPath, 'app', 'vendor', 'rrrocket', 'rrrocket.exe');
  assert.equal(rrrocketPath({ appDir, resourcesPath, exists: f => f === packaged }), packaged);
  assert.equal(rrrocketPath({ appDir, resourcesPath, exists: () => true }), path.join(appDir, 'vendor', 'rrrocket', 'rrrocket.exe'));
});
test('reparse decision respects stats, forward model versions, and sticky failures', () => {
  const stat = { mtimeMs: 10, size: 20 }, entry = { ...stat, modelV: 1 };
  assert.equal(needsParse(null, stat, 1), true);
  assert.equal(needsParse(entry, stat, 1), false);
  assert.equal(needsParse(entry, stat, 2), true);
  assert.equal(needsParse({ ...entry, modelV: 3 }, stat, 2), false);
  assert.equal(needsParse(entry, { ...stat, size: 21 }, 1), true);
  assert.equal(needsParse(entry, { ...stat, mtimeMs: 11 }, 1), true);
  assert.equal(needsParse({ ...entry, error: 'bad replay' }, stat, 1), false);
  assert.equal(needsParse({ ...entry, error: 'bad replay' }, stat, 2), true);
  assert.equal(needsParse({ ...entry, error: 'bad replay', appV: '1' }, stat, 1, '2'), true);
  assert.equal(needsParse({ ...entry, error: 'bad replay', appV: '1' }, stat, 1, '1'), false);
  assert.equal(needsParse({ ...entry, error: 'bad replay' }, { ...stat, size: 21 }, 99), true);
});
test('LRU retains eight models and promotes reads and replacements', () => {
  const lru = new LRU();
  for (let i = 0; i < 8; i++) lru.set(i, { i });
  assert.equal(lru.get(0).i, 0); lru.set(8, { i: 8 });
  assert.equal(lru.get(1), undefined); assert.equal(lru.cache.size, 8);
  lru.set(2, { i: 20 }); lru.set(9, {});
  assert.equal(lru.get(3), undefined); assert.equal(lru.get(2).i, 20);
});
test('settings validate, persist and merge free-form UI preferences', t => {
  const dir = temp(t), s = new Settings(dir);
  assert.deepEqual({ ...s.get(), clips: undefined }, { meId: null, replayDirs: [], ui: {}, clips: undefined });
  assert.equal(s.get().clips.fps, 60);
  assert.equal(s.get().clips.rlDir, '');
  assert.equal(s.get().clips.bakkesExe, '');
  s.save({ meId: 'epic:me', ui: { theme: 'blue' } }); s.save({ ui: { zoom: 1.2 } });
  assert.deepEqual(new Settings(dir).get().ui, { theme: 'blue', zoom: 1.2 });
  assert.throws(() => s.save({ replayDirs: [null] })); assert.throws(() => s.save({ ui: [] }));
  const value = s.get(); value.ui.theme = 'bad'; assert.equal(s.get().ui.theme, 'blue');
});
test('parse function returns the compact model and header without writing to disk', async t => {
  const dir = temp(t); const file = path.join(dir, 'sample.replay');
  const result = await parseReplay({ file, dataDir: dir }, {
    runParser: async (_exe, input) => { assert.equal(input, file); return '{"header":true}'; },
    extractor: { MODEL_VERSION: 7, extract: (json, opts) => { assert.equal(json.header, true); assert.equal(opts.file, file); return model(); } }
  });
  assert.equal(result.modelV, 7); assert.equal(result.id, ID); assert.equal(result.summary.tracks, undefined);
  assert.deepEqual(result.model, model()); assert.deepEqual(fs.readdirSync(dir), []);
  await assert.rejects(parseReplay({ file, dataDir: dir }, { runParser: async () => '{}', extractor: { extract: () => ({ id: '../bad' }) } }), /valid header Id/);
});
test('parser streams large stdout without the default exec maxBuffer', async () => {
  const fakeSpawn = (exe, args, options) => {
    assert.equal(exe, 'parser.exe'); assert.deepEqual(args, ['-n', 'sample.replay']); assert.equal(options.windowsHide, true);
    const child = new EventEmitter(); child.stdout = new EventEmitter(); child.stderr = new EventEmitter();
    process.nextTick(() => { for (let i = 0; i < 20; i++) child.stdout.emit('data', Buffer.alloc(1024 * 1024, 'x')); child.emit('close', 0); });
    return child;
  };
  assert.equal((await runParser('parser.exe', 'sample.replay', fakeSpawn)).length, 20 * 1024 * 1024);
});
test('parser resource exits retry on the next scan while parse errors persist', async t => {
  const replays = temp(t); fs.writeFileSync(path.join(replays, 'a.replay'), 'a');
  const failures = [
    [null, 'SIGKILL'], [0xC0000017], [0xC00000FD], [3221225477], [-1073741571], [0xC000009A],
    [1, null, ['memory allo', 'cation failed', ' '.repeat(8000)]], [2, null, ['Out of memory']],
    [1, null, ['parse error: invalid replay']]
  ];
  const parse = ({ file }) => runParser('parser.exe', file, () => {
    const child = new EventEmitter(); child.stdout = new EventEmitter(); child.stderr = new EventEmitter();
    const [code, signal, chunks = []] = failures.shift();
    process.nextTick(() => { for (const chunk of chunks) child.stderr.emit('data', chunk); child.emit('close', code, signal); });
    return child;
  });
  const store = new Store(temp(t), { modelV: 1, parse }); t.after(() => store.close());
  while (failures.length > 1) {
    assert.equal((await store.scan([replays])).failed, 1);
    assert.deepEqual(store.index.entries, {});
  }
  assert.equal((await store.scan([replays])).failed, 1);
  assert.match(Object.values(store.index.entries)[0].error, /parse error/);
  assert.equal((await store.scan([replays])).failed, 0);
});
test('scan persists index, skips unchanged files, reparses updates and bounds concurrency to two', async t => {
  const dir = temp(t), replays = path.join(dir, 'replays'); fs.mkdirSync(replays);
  for (const name of ['a', 'b', 'c']) fs.writeFileSync(path.join(replays, `${name}.replay`), name);
  let calls = 0, active = 0, peak = 0, release; const barrier = new Promise(r => { release = r; });
  const parse = async ({ file }) => {
    calls++; peak = Math.max(peak, ++active); if (active === 2) release();
    await Promise.race([barrier, new Promise(r => setTimeout(r, 50))]); active--;
    const id = path.basename(file)[0].toUpperCase().repeat(32);
    return parsed(model(id));
  };
  const store = new Store(dir, { modelV: 1, parse, analysis: { summarize: m => ({ id: m.id, date: m.date }) } }); t.after(() => store.close());
  assert.deepEqual(await store.scan([replays]), { added: 3, updated: 0, failed: 0 }); assert.equal(peak, 2);
  assert.equal(store.summaries('epic:me').length, 3);
  assert.equal(store.load(ID), store.load(ID));
  assert.deepEqual(await store.scan([replays]), { added: 0, updated: 0, failed: 0 }); assert.equal(calls, 3);
  fs.appendFileSync(path.join(replays, 'a.replay'), 'changed');
  assert.deepEqual(await store.scan([replays]), { added: 0, updated: 1, failed: 0 });
  const restored = new Store(dir, { modelV: 1, parse }); t.after(() => restored.close());
  assert.deepEqual(await restored.scan([replays]), { added: 0, updated: 0, failed: 0 });
  restored.options.modelV = 2;
  assert.deepEqual(await restored.scan([replays]), { added: 0, updated: 3, failed: 0 });
});
test('rescan IPC returns counts from a scan started after the active scan', async t => {
  const replays = temp(t), dir = temp(t);
  fs.writeFileSync(path.join(replays, 'a.replay'), 'a');
  const { promise: started, resolve: start } = Promise.withResolvers();
  const { promise: barrier, resolve: release } = Promise.withResolvers();
  const parse = async ({ file }) => {
    start(); await barrier;
    return parsed(model(path.basename(file)[0].toUpperCase().repeat(32)));
  };
  const store = new Store(dir, { modelV: 1, parse }); t.after(() => store.close());
  const handlers = new Map(), main = path.resolve(__dirname, '../src/main.js'), mainRequire = createRequire(main);
  const electron = { app: { setName() {}, setPath() {}, getPath: () => dir, on() {}, whenReady: () => new Promise(() => {}) },
    ipcMain: { handle: (channel, fn) => handlers.set(channel, fn) } };
  vm.runInNewContext(`(function () {
    ${fs.readFileSync(main, 'utf8')}
    store = testStore; settings = { get: () => ({}) }; registerIpc();
  })()`, {
    __dirname: path.dirname(main),
    testStore: store, process: { argv: [], stdout: new EventEmitter(), stderr: new EventEmitter() },
    require: id => id === 'electron' ? electron : id === './lib/paths' ? { replayDirs: () => [replays] } : mainRequire(id)
  });
  const first = store.scan([replays]); await started;
  for (const name of ['b', 'c']) fs.writeFileSync(path.join(replays, `${name}.replay`), name);
  const rescan = handlers.get('rl:rescan')(); release();
  assert.deepEqual(await first, { added: 1, updated: 0, failed: 0 });
  const result = await rescan;
  assert.equal(result.ok, true); assert.deepEqual(result.value, { added: 2, updated: 0, failed: 0 });
});
const permanent = message => Object.assign(new Error(message), { permanent: true });
test('real parse failures persist; retry on file change, model or app version change', async t => {
  const dir = temp(t), replays = path.join(dir, 'replays'); fs.mkdirSync(replays);
  const file = path.join(replays, 'broken.replay'); fs.writeFileSync(file, 'broken'); let calls = 0;
  const parse = async () => { calls++; throw permanent('invalid replay'); };
  const store = new Store(dir, { modelV: 1, appVersion: '1', parse });
  assert.deepEqual(await store.scan([replays]), { added: 0, updated: 0, failed: 1 }); store.close();
  const same = new Store(dir, { modelV: 1, appVersion: '1', parse });
  assert.equal(Object.values(same.index.entries)[0].error, 'invalid replay');
  assert.equal((await same.scan([replays])).failed, 0); assert.equal(calls, 1); same.close();
  const app2 = new Store(dir, { modelV: 1, appVersion: '2', parse });
  assert.equal((await app2.scan([replays])).failed, 1); assert.equal(calls, 2); app2.close();
  const restored = new Store(dir, { modelV: 10, appVersion: '2', parse }); t.after(() => restored.close());
  assert.equal((await restored.scan([replays])).failed, 1); assert.equal(calls, 3);
  fs.appendFileSync(file, 'again'); assert.equal((await restored.scan([replays])).failed, 1); assert.equal(calls, 4);
  assert.deepEqual(restored.players(), []);
});
test('transient parse errors and closed stores are not recorded and retry next scan', async t => {
  const dir = temp(t), replays = path.join(dir, 'replays'); fs.mkdirSync(replays);
  fs.writeFileSync(path.join(replays, 'a.replay'), 'a'); let mode = 'timeout';
  const parse = async () => {
    if (mode === 'timeout') throw new Error('Replay parser timed out');
    return parsed(model());
  };
  const store = new Store(dir, { modelV: 1, parse }); t.after(() => store.close());
  assert.equal((await store.scan([replays])).failed, 1); assert.deepEqual(store.index.entries, {});
  const scan = store.scan([replays]); store.closed = true; store.pool.close();
  await scan; assert.deepEqual(store.index.entries, {}); store.closed = false;
  mode = 'ok'; assert.deepEqual(await store.scan([replays]), { added: 1, updated: 0, failed: 0 });
  const closing = new Store(temp(t), { modelV: 1, parse: async () => { closing.closed = true; throw permanent('late'); } });
  fs.writeFileSync(path.join(replays, 'b.replay'), 'b');
  await closing.scan([replays]); assert.deepEqual(closing.index.entries, {});
});
test('duplicate replay ids index once, stay stable across scans, and promote when the primary vanishes', async t => {
  const dir = temp(t), replays = path.join(dir, 'replays'); fs.mkdirSync(replays);
  for (const n of ['a', 'b']) fs.writeFileSync(path.join(replays, `${n}.replay`), n);
  let calls = 0;
  const parse = async () => { calls++; return parsed(model()); };
  const store = new Store(dir, { modelV: 1, parse, analysis: { summarize: x => ({ id: x.id }) } }); t.after(() => store.close());
  let emitted = 0; store.on('matchAdded', () => emitted++);
  assert.deepEqual(await store.scan([replays]), { added: 1, updated: 0, failed: 0 });
  const primary = store.index.entries[ID].file; assert.equal(emitted, 1); const seen = calls;
  assert.deepEqual(await store.scan([replays]), { added: 0, updated: 0, failed: 0 });
  assert.equal(calls, seen); assert.equal(emitted, 1); assert.equal(store.index.entries[ID].file, primary);
  assert.equal(store.summaries('epic:me').length, 1); assert.equal(store.has(ID), true);
  fs.rmSync(primary);
  assert.deepEqual(await store.scan([replays]), { added: 0, updated: 1, failed: 0 });
  assert.notEqual(store.index.entries[ID].file, primary);
});
test('duplicate scans and import identification preserve the primary model and its caches', async t => {
  const replays = temp(t), imports = temp(t), primary = path.join(replays, 'a.replay'), duplicate = path.join(replays, 'b.replay');
  const imported = path.join(imports, 'c.replay'); fs.writeFileSync(primary, 'primary'); fs.writeFileSync(imported, 'import');
  const parse = task => parseReplay(task, {
    runParser: async (_exe, file) => JSON.stringify(fs.readFileSync(file, 'utf8')),
    extractor: { MODEL_VERSION: 1, extract: (map, { file }) => ({ ...model(), file, map }) }
  });
  const store = new Store(temp(t), { modelV: 1, parse }); t.after(() => store.close());
  const readDisk = () => JSON.parse(fs.readFileSync(store.file(ID), 'utf8'));
  const derivedMap = () => store.derived(ID, 'map', m => m.map);
  await store.scan([replays]);
  const cached = store.load(ID); assert.equal(derivedMap(), 'primary');
  assert.equal(await store.identify(imported), ID); assert.equal(store.has(ID), true); assert.equal(readDisk().file, primary);
  fs.writeFileSync(duplicate, 'duplicate');
  assert.deepEqual(await store.scan([replays]), { added: 0, updated: 0, failed: 0 });
  assert.equal(readDisk().file, primary); assert.equal(store.index.entries[ID].summary.map, 'primary');
  assert.equal(store.load(ID), cached); assert.equal(derivedMap(), 'primary');
  fs.appendFileSync(primary, ' updated');
  assert.deepEqual(await store.scan([replays]), { added: 0, updated: 1, failed: 0 });
  assert.equal(readDisk().map, 'primary updated'); assert.equal(store.load(ID).map, 'primary updated');
  assert.equal(derivedMap(), 'primary updated');
});
test('missing or corrupt parsed models drop the entry instead of breaking listings; reparsed next scan', async t => {
  const dir = temp(t), replays = path.join(dir, 'replays'); fs.mkdirSync(replays);
  for (const n of ['a', 'b', 'c']) fs.writeFileSync(path.join(replays, `${n}.replay`), n);
  const parse = async ({ file }) => {
    return parsed(model(path.basename(file)[0].toUpperCase().repeat(32)));
  };
  const store = new Store(dir, { modelV: 1, parse, analysis: { summarize: x => ({ id: x.id, date: x.date }), heatPoints: () => [] } }); t.after(() => store.close());
  await store.scan([replays]);
  fs.rmSync(path.join(dir, 'parsed', `${ID}.json`)); fs.writeFileSync(path.join(dir, 'parsed', `${ID2}.json`), '{bad');
  assert.deepEqual(store.summaries('epic:me').map(s => s.id), ['C'.repeat(32)]);
  assert.equal(store.index.entries[ID], undefined); assert.equal(store.index.entries[ID2], undefined);
  assert.equal(store.derived(ID, 'k', () => 1), null);
  assert.deepEqual(await store.scan([replays]), { added: 2, updated: 0, failed: 0 });
  assert.equal(store.summaries('epic:me').length, 3);
});
test('index entries are validated on load; null or file-less entries are dropped', t => {
  const dir = temp(t); fs.mkdirSync(path.join(dir, 'parsed'), { recursive: true });
  const good = { file: 'x.replay', mtimeMs: 1, size: 1, modelV: 1, summary: headerSummary(model()) };
  fs.writeFileSync(path.join(dir, 'index.json'), JSON.stringify({ v: 1, entries: { [ID]: good, [ID2]: null, c: { summary: {} }, d: 5, e: { file: 'y', mtimeMs: 1, size: 1 } } }));
  const store = new Store(dir, { modelV: 1 }); t.after(() => store.close());
  assert.deepEqual(Object.keys(store.index.entries), [ID]);
  fs.writeFileSync(path.join(dir, 'index.json'), 'null'); assert.deepEqual(new Store(dir, { modelV: 1 }).index.entries, {});
});
test('malformed index summaries are dropped on load and reparsed on the next scan', async t => {
  const dir = temp(t), replays = temp(t);
  const badFields = [{ players: 42 }, { players: [null] }, { players: [{ id: 42 }] }, { score: {} }, { score: [1, '0'] }, { date: 42 }, { id: 42 }];
  const entries = Object.fromEntries(badFields.map((fields, i) => {
    const id = String(i).repeat(32), file = path.join(replays, `${i}.replay`); fs.writeFileSync(file, 'a');
    const { mtimeMs, size } = fs.statSync(file);
    return [id, { file, mtimeMs, size, modelV: 1, summary: { ...headerSummary(model(id)), ...fields } }];
  }));
  fs.writeFileSync(path.join(dir, 'index.json'), JSON.stringify({ v: 1, entries }));
  const parse = async ({ file }) => parsed(model(path.basename(file, '.replay').repeat(32)));
  const store = new Store(dir, { modelV: 1, parse, analysis: { summarize: m => ({ id: m.id, date: m.date }) } });
  t.after(() => store.close());
  assert.deepEqual(store.index.entries, {}); assert.equal(store.profile().id, null); assert.deepEqual(store.summaries('epic:me'), []);
  assert.deepEqual(await store.scan([replays]), { added: badFields.length, updated: 0, failed: 0 });
  assert.equal(store.profile().id, 'epic:me'); assert.equal(store.summaries('epic:me').length, badFields.length);
});
test('derived data is computed once per key and invalidated when a match is reparsed', t => {
  const dir = temp(t), store = new Store(dir, { modelV: 1 }); t.after(() => store.close());
  fs.writeFileSync(path.join(dir, 'parsed', `${ID}.json`), JSON.stringify(model()));
  store.index.entries[ID] = { file: 'x', mtimeMs: 1, size: 1, modelV: 1, summary: {} }; let n = 0;
  assert.equal(store.derived(ID, 'k', () => ++n), 1); assert.equal(store.derived(ID, 'k', () => ++n), 1);
  store.forget(ID); assert.equal(store.derived(ID, 'k', () => ++n), 2);
});
test('startup sweeps orphaned temp files', t => {
  const dir = temp(t); fs.mkdirSync(path.join(dir, 'parsed'));
  for (const f of ['index.json.1.tmp', 'parsed/x.json.2.tmp']) fs.writeFileSync(path.join(dir, f), '');
  fs.writeFileSync(path.join(dir, 'keep.json'), '{}'); new Store(dir, { modelV: 1 }).close();
  assert.deepEqual(fs.readdirSync(dir).sort(), ['index.json', 'keep.json', 'parsed']); assert.deepEqual(fs.readdirSync(path.join(dir, 'parsed')), []);
});
test('identity aggregation counts each replay once, ignores bots and honors configured identity', t => {
  const store = new Store(temp(t), { modelV: 1 }); t.after(() => store.close());
  assert.equal(store.profile().id, null);
  const me = { id: 'epic:me', name: 'Old', platform: 'Epic' }, other = { id: 'steam:other', name: 'Other', platform: 'Steam' };
  store.index.entries = {
    [ID]: { summary: { date: '2026-01-01', players: [me, me, other, { id: 'bot', bot: true }] } },
    [ID2]: { summary: { date: '2026-02-01', players: [{ ...me, name: 'New' }] } }
  };
  assert.equal(store.players()[0].matches, 2); assert.equal(store.profile().name, 'New');
  assert.equal(store.profile('steam:other').name, 'Other'); assert.equal(store.profile('epic:missing').id, 'epic:missing');
});
test('preload exposes every contract method, unwraps IPC and unsubscribes events', async () => {
  let api, listener, removed, zoom = 1;
  const ipc = { invoke: async (channel, ...args) => ({ ok: true, value: { channel, args } }),
    on: (channel, cb) => { listener = cb; }, removeListener: (channel, cb) => { removed = cb; } };
  vm.runInNewContext(fs.readFileSync(path.resolve(__dirname, '../src/preload.js'), 'utf8'), { require: () => ({
    contextBridge: { exposeInMainWorld: (name, value) => { assert.equal(name, 'rlAPI'); api = value; } }, ipcRenderer: ipc,
    webFrame: { getZoomFactor: () => zoom, setZoomFactor: z => { zoom = z; } }
  }) });
  assert.deepEqual(Object.keys(api).sort(), ['env','updateState','checkUpdate','installUpdate','onUpdate','profile','summaries','progress','lobby','goals','saveCard','getSettings','setSettings','listMatches','match','matches','replay','heat','players','allHighlights','rescan','importReplay','openReplayFolder','reveal','onMatchAdded','onScanProgress','getZoom','setZoom','clipStatus','installPlugin','record','cancelRecord','onRecord','scanHistory','cancelHistory','onHistory','listClips','deleteClip','montage','onMontage','watchInGame','openPath'].sort());
  assert.equal((await api.match(ID, 'epic:me')).channel, 'rl:match');
  let payload; const off = api.onMatchAdded(v => { payload = v; }); listener({}, 123); off();
  assert.equal(payload, 123); assert.equal(listener, removed);
  api.setZoom(1.2); assert.equal(api.getZoom(), 1.2);
  ipc.invoke = async () => ({ ok: false, error: 'test failure' }); await assert.rejects(api.env(), /test failure/);
});
