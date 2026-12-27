'use strict';
const fs = require('node:fs');
const path = require('node:path');
const { createHash } = require('node:crypto');
const { EventEmitter } = require('node:events');
const { Worker } = require('node:worker_threads');
const { writeJson, sweepTmp } = require('./settings');

// Bump when analysis output changes; part of the cached view key and of derived-data keys.
const ANALYSIS_V = 7;
const DERIVED_LIMIT = 1500000;
// Recorded failures are retried when the model or app version changes; file changes always reparse.
function needsParse(entry, stat, modelV, appV) {
  if (!entry || entry.mtimeMs !== stat.mtimeMs || entry.size !== stat.size) return true;
  if (entry.error) return (entry.modelV || 0) < modelV || entry.appV !== appV;
  return (entry.modelV || 0) < modelV;
}
const sameFile = (a, b) => path.resolve(a).toLowerCase() === path.resolve(b).toLowerCase();
const isReplayId = id => typeof id === 'string' && /^[0-9A-F]{32}$/.test(id);
function validEntry(id, e) {
  if (typeof e?.file !== 'string' || !e.file || !Number.isFinite(e.mtimeMs) || !Number.isFinite(e.size)) return false;
  const s = e.summary;
  if (s == null) return (typeof e.error === 'string' && !!e.error) || isReplayId(e.dupOf);
  return isReplayId(id) && s.id === id && (s.date === null || typeof s.date === 'string') &&
    (s.map == null || typeof s.map === 'string') && Array.isArray(s.score) && s.score.length === 2 && s.score.every(Number.isFinite) &&
    Array.isArray(s.players) && s.players.every(p => p && typeof p === 'object' && typeof p.id === 'string' &&
      (p.name == null || typeof p.name === 'string') && (p.platform == null || typeof p.platform === 'string') &&
      (p.bot == null || typeof p.bot === 'boolean'));
}
class LRU {
  constructor(limit = 8) { this.limit = limit; this.cache = new Map(); }
  get(key) {
    if (!this.cache.has(key)) return undefined;
    const value = this.cache.get(key); this.cache.delete(key); this.cache.set(key, value); return value;
  }
  set(key, value) {
    this.cache.delete(key); this.cache.set(key, value);
    while (this.cache.size > this.limit) this.cache.delete(this.cache.keys().next().value);
    return value;
  }
  delete(key) { this.cache.delete(key); }
}
class WorkerPool {
  constructor(size = 2) { this.size = size; this.slots = []; this.queue = []; this.closed = false; }
  run(task) {
    if (this.closed) return Promise.reject(new Error('Parser pool is closed'));
    return new Promise((resolve, reject) => { this.queue.push({ task, resolve, reject }); this.pump(); });
  }
  pump() {
    while (this.queue.length) {
      let slot = this.slots.find(s => !s.job);
      if (!slot && this.slots.length < this.size) {
        const worker = new Worker(path.join(__dirname, 'parseWorker.js'), { resourceLimits: { maxOldGenerationSizeMb: 1024 } });
        slot = { worker, job: null }; this.slots.push(slot);
        worker.on('message', result => {
          const job = slot.job; slot.job = null;
          if (job) result.ok ? job.resolve(result.value) : job.reject(Object.assign(new Error(result.error), { permanent: !!result.permanent }));
          this.pump();
        });
        const failed = error => {
          if (!this.slots.includes(slot)) return;
          this.slots.splice(this.slots.indexOf(slot), 1);
          slot.job?.reject(error); slot.job = null;
          void worker.terminate(); this.pump();
        };
        worker.on('error', failed);
        worker.on('exit', code => failed(new Error(`Parser worker exited ${code}`)));
      }
      if (!slot) return;
      slot.job = this.queue.shift(); slot.worker.postMessage(slot.job.task);
    }
  }
  close() {
    this.closed = true;
    for (const job of this.queue.splice(0)) job.reject(new Error('Parser pool closed'));
    for (const slot of this.slots.splice(0)) { slot.job?.reject(new Error('Parser pool closed')); void slot.worker.terminate(); }
  }
}
class Store extends EventEmitter {
  constructor(dataDir, options = {}) {
    super(); this.dataDir = dataDir; this.indexFile = path.join(dataDir, 'index.json');
    this.index = { v: 1, entries: {} }; this.cache = new LRU(8);     this.options = options; this.pool = new WorkerPool(2); this.closed = false; this.derivedCache = new Map(); this.derivedCost = 0;
    this.dirWatchers = new Map();
    fs.mkdirSync(path.join(dataDir, 'parsed'), { recursive: true });
    sweepTmp(dataDir); sweepTmp(path.join(dataDir, 'parsed'));
    try {
      const index = JSON.parse(fs.readFileSync(this.indexFile, 'utf8'));
      if (index && index.v === 1 && index.entries && typeof index.entries === 'object' && !Array.isArray(index.entries)) {
        index.entries = Object.fromEntries(Object.entries(index.entries).filter(([id, e]) => validEntry(id, e))); this.index = index;
      }
    } catch {}
  }
  version() {
    if (this.options.modelV != null) return this.options.modelV;
    try { return require('./rl/extract').MODEL_VERSION; } catch { return 1; }
  }
  analysis() { return this.options.analysis || require('./rl/analysis'); }
  flush() { writeJson(this.indexFile, this.index); }
  entries() { return Object.entries(this.index.entries).filter(([, e]) => !e.error && e.summary); }
  file(id) {
    if (!isReplayId(id)) throw new Error('Invalid replay ID');
    return path.join(this.dataDir, 'parsed', `${id}.json`);
  }
  load(id) {
    const file = this.file(id);
    const cached = this.cache.get(id); if (cached) return cached;
    const model = JSON.parse(fs.readFileSync(file, 'utf8'));
    if (!model || typeof model !== 'object') throw new Error('Corrupt parsed model');
    return this.cache.set(id, model);
  }
  // Missing or corrupt model: drop the index entry so the next scan reparses the file.
  tryLoad(id) {
    try { return this.load(id); } catch { this.drop(id); return null; }
  }
  drop(id) { delete this.index.entries[id]; this.cache.delete(id); this.forget(id); this.flush(); }
  forget(id) {
    for (const key of [...this.derivedCache.keys()]) if (key.startsWith(`${id}|`)) { this.derivedCost -= this.derivedCache.get(key).cost; this.derivedCache.delete(key); }
  }
  // Per-match derived data (highlights, heat points), computed once per (id, modelV, analysis version, key).
  derived(id, key, compute, cost = v => v?.length || 1) {
    const entry = this.index.entries[id]; if (!entry) return null;
    const full = `${id}|${entry.modelV}|${ANALYSIS_V}|${key}`, hit = this.derivedCache.get(full);
    if (hit) { this.derivedCache.delete(full); this.derivedCache.set(full, hit); return hit.value; }
    const model = this.tryLoad(id); if (!model) return null;
    const value = compute(model), c = cost(value);
    this.derivedCache.set(full, { value, cost: c }); this.derivedCost += c;
    while (this.derivedCost > DERIVED_LIMIT && this.derivedCache.size > 1) {
      const [oldKey, old] = this.derivedCache.entries().next().value; this.derivedCache.delete(oldKey); this.derivedCost -= old.cost;
    }
    return value;
  }
  hasFile(file) {
    return Object.values(this.index.entries).some(e => !e.error && !e.dupOf && sameFile(e.file, file));
  }
  players() {
    const rows = new Map();
    for (const [, e] of this.entries()) {
      const seen = new Set();
      for (const p of e.summary.players || []) {
        if (p.bot || !p.id || seen.has(p.id)) continue;
        seen.add(p.id);
        const previous = rows.get(p.id);
        const latest = !previous || String(e.summary.date || '') >= String(previous.lastSeen || '');
        rows.set(p.id, { id: p.id, name: latest ? p.name : previous.name, platform: latest ? p.platform : previous.platform,
          matches: (previous?.matches || 0) + 1, lastSeen: latest ? e.summary.date : previous.lastSeen });
      }
    }
    return [...rows.values()].sort((a, b) => b.matches - a.matches || String(b.lastSeen || '').localeCompare(String(a.lastSeen || '')) || a.id.localeCompare(b.id));
  }
  profile(meId = null) {
    const players = this.players();
    const p = meId ? players.find(p => p.id === meId) : players[0];
    return { id: p?.id || meId || null, name: p?.name || null, platform: p?.platform || null };
  }
  summaries(meId) {
    const rows = []; let changed = false;
    for (const [id, entry] of this.entries()) {
      if (meId && !entry.summary.players?.some(p => p.id === meId)) continue;
      if (!entry.summary.view || entry.summary.who !== meId || entry.summary.viewV !== ANALYSIS_V) {
        const model = this.tryLoad(id); changed = true;
        if (!model) continue;
        entry.summary.view = this.analysis().summarize(model, meId);
        entry.summary.who = meId; entry.summary.viewV = ANALYSIS_V;
      }
      rows.push(entry.summary.view);
    }
    if (changed) this.flush();
    return rows.sort((a, b) => String(b.date || '').localeCompare(String(a.date || '')));
  }
  async runParse(file) {
    return (this.options.parse || (task => this.pool.run(task)))({ file, parserPath: this.options.parserPath });
  }
  // Replay id of a file without indexing it (used to detect duplicate imports).
  async identify(file) { return (await this.runParse(file)).id; }
  has(id) { const e = this.index.entries[id]; return !!e?.summary && !e.error && fs.existsSync(e.file); }
  async parseFile(file, counts) {
    const stat = await fs.promises.stat(file);
    if (!stat.isFile()) return;
    const old = Object.entries(this.index.entries).find(([, e]) => sameFile(e.file, file));
    const orphan = old?.[1].dupOf && !fs.existsSync(this.index.entries[old[1].dupOf]?.file || '');
    if (!needsParse(old?.[1], stat, this.version(), this.options.appVersion) && !orphan) return;
    try {
      const result = await this.runParse(file);
      if (this.closed) return;
      const current = this.index.entries[result.id];
      if (current?.summary && !sameFile(current.file, file) && fs.existsSync(current.file)) {
        // Same replay id under another existing path: index this file as a duplicate, never flip-flop the entry.
        const key = `dup:${createHash('sha256').update(path.resolve(file).toLowerCase()).digest('hex')}`;
        if (old && old[0] !== key) delete this.index.entries[old[0]];
        this.index.entries[key] = { file, mtimeMs: stat.mtimeMs, size: stat.size, modelV: result.modelV, dupOf: result.id };
        this.flush(); return;
      }
      const existed = !!current?.summary;
      writeJson(this.file(result.id), result.model);
      if (old && old[0] !== result.id) delete this.index.entries[old[0]];
      this.index.entries[result.id] = { file, mtimeMs: stat.mtimeMs, size: stat.size, modelV: result.modelV, summary: result.summary };
      this.cache.delete(result.id); this.forget(result.id); this.flush();
      counts[existed ? 'updated' : 'added']++;
      this.emit('matchAdded', result.summary);
    } catch (error) {
      counts.failed++;
      // Only real parse/extract failures are recorded; closed pool, timeouts, spawn errors and OOM are retried next scan.
      if (!error.permanent || this.closed) return;
      const id = old?.[0] || `failed:${createHash('sha256').update(path.resolve(file).toLowerCase()).digest('hex')}`;
      this.index.entries[id] = { file, mtimeMs: stat.mtimeMs, size: stat.size, modelV: this.version(), appV: this.options.appVersion, error: error.message || String(error) };
      if (old) { this.cache.delete(old[0]); this.forget(old[0]); }
      this.flush();
    }
  }
  scan(dirs = []) {
    if (this.scanning) { this.pendingDirs = dirs; return this.scanning; }
    this.scanning = this.scanDirs(dirs).finally(() => {
      this.scanning = null;
      if (this.pendingDirs && !this.closed) {
        const next = this.pendingDirs; this.pendingDirs = null;
        void this.scan(next).catch(error => this.emit('scanError', error));
      }
    });
    return this.scanning;
  }
  // Waits out any in-flight scan, then runs a new one so the counts reflect the current disk state.
  async freshScan(dirs) {
    while (this.scanning) await this.scanning.catch(() => {});
    return this.scan(dirs);
  }
  async scanDirs(dirsSource) {
    const dirs = typeof dirsSource === 'function' ? dirsSource() : dirsSource, files = new Set();
    if (this.watchSource) this.syncWatchers(dirs);
    for (const dir of dirs) {
      try { for (const name of await fs.promises.readdir(dir)) if (/.replay$/i.test(name)) files.add(path.resolve(dir, name)); } catch {}
    }
    const counts = { added: 0, updated: 0, failed: 0 };
    const queue = [...files]; let done = 0;
    this.emit('scanProgress', { done: 0, total: queue.length, current: null });
    const work = async () => {
      while (queue.length && !this.closed) {
        const file = queue.shift();
        try { await this.parseFile(file, counts); }
        catch (error) { this.emit('scanError', error); }
        this.emit('scanProgress', { done: ++done, total: files.size, current: file });
      }
    };
    await Promise.all([work(), work()]); return counts;
  }
  // Watches every existing dir not yet watched; returns true when a new watcher was added.
  syncWatchers(dirs) {
    let added = false;
    for (const dir of dirs) {
      if (this.dirWatchers.has(dir) || this.closed) continue;
      try {
        const watcher = fs.watch(dir, () => this.scheduleScan());
        // A failed watcher is dropped, not rescheduled; the next scan or poll re-adds it if the dir is back.
        watcher.on('error', () => { watcher.close(); if (this.dirWatchers.get(dir) === watcher) this.dirWatchers.delete(dir); });
        this.dirWatchers.set(dir, watcher); added = true;
      } catch {}
    }
    return added;
  }
  scheduleScan() {
    if (this.closed || !this.watchSource) return;
    clearTimeout(this.watchTimer);
    this.watchTimer = setTimeout(() => { void this.scan(this.watchSource).catch(error => this.emit('scanError', error)); }, 1000);
  }
  // dirs: array, or a function returning the current array (re-evaluated on every scan and poll).
  watch(dirs) {
    this.stopWatching(); this.watchSource = dirs;
    const current = () => typeof dirs === 'function' ? dirs() : dirs;
    this.syncWatchers(current());
    this.pollTimer = setInterval(() => { if (this.syncWatchers(current())) this.scheduleScan(); }, 60000); this.pollTimer.unref?.();
  }
  stopWatching() {
    clearTimeout(this.watchTimer); clearInterval(this.pollTimer); this.watchSource = null;
    for (const watcher of this.dirWatchers.values()) watcher.close(); this.dirWatchers.clear();
  }
  close() { this.closed = true; this.stopWatching(); this.pool.close(); this.flush(); }
}
module.exports = { Store, LRU, WorkerPool, needsParse, ANALYSIS_V };
