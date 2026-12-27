'use strict';
// Octane Lab updates itself from the GitHub releases of Ze-Chr0ME/octane-lab. The newest installer is downloaded in the
// background, checked against the sha256 GitHub lists for it, and run silently: on "Restart to update", or when the app
// is closed. Running from the source only reports that a release exists.
const fs = require('node:fs');
const path = require('node:path');
const { createHash } = require('node:crypto');
const { spawn } = require('node:child_process');
const { Readable } = require('node:stream');
const { pipeline } = require('node:stream/promises');

const REPO = 'Ze-Chr0ME/octane-lab';
const SETUP = /^Octane-Lab-Setup-[\w.-]+\.exe$/;
const headers = { 'User-Agent': 'octane-lab' };

// "v1.10.2" > "1.9.7". A pre-release suffix is ignored: /releases/latest never lists those.
function cmpVersion(a, b) {
  const [pa, pb] = [a, b].map(v => String(v).replace(/^v/i, '').split('-')[0].split('.').map(n => parseInt(n, 10) || 0));
  for (let i = 0; i < Math.max(pa.length, pb.length); i++) if ((pa[i] || 0) !== (pb[i] || 0)) return (pa[i] || 0) - (pb[i] || 0);
  return 0;
}

class Updater {
  constructor({ dir, version, installed, fetch = globalThis.fetch, start = spawn, onChange = () => {} }) {
    Object.assign(this, { dir, fetch, start, onChange });
    this.release = null;
    this.file = null; // the verified installer
    // status: idle | checking | current | available | downloading | ready | error
    this.st = { current: version, installed, status: 'idle', latest: null, notes: '', progress: 0, error: '' };
  }
  state() { return { ...this.st }; }
  set(patch) { Object.assign(this.st, patch); this.onChange(this.state()); }

  // Looks for a newer release and, in an installed copy, downloads it.
  async check() {
    if (['checking', 'downloading', 'ready'].includes(this.st.status)) return this.state();
    this.set({ status: 'checking', error: '' });
    try {
      const res = await this.fetch(`https://api.github.com/repos/${REPO}/releases/latest`, { headers: { ...headers, Accept: 'application/vnd.github+json' } });
      if (!res.ok) throw new Error(`GitHub answered HTTP ${res.status}`);
      const r = await res.json(), asset = (r.assets || []).find(a => SETUP.test(a.name)), version = String(r.tag_name || '').replace(/^v/i, '');
      if (cmpVersion(version, this.st.current) <= 0) {
        fs.rmSync(this.dir, { recursive: true, force: true }); // the installer that just ran
        this.set({ status: 'current', latest: version });
        return this.state();
      }
      const sha256 = /^sha256:([0-9a-f]{64})$/i.exec(asset?.digest || '')?.[1].toLowerCase();
      if (!asset || !sha256) throw new Error(`Release ${version} has no installer to download yet`);
      this.release = { url: asset.browser_download_url, size: asset.size, name: asset.name, sha256 };
      this.set({ status: 'available', latest: version, notes: String(r.body || '').trim() });
      if (this.st.installed) await this.download(this.release);
    } catch (error) { this.set({ status: 'error', progress: 0, error: error.message }); }
    return this.state();
  }
  async download(rel) {
    fs.mkdirSync(this.dir, { recursive: true });
    const file = path.join(this.dir, rel.name), part = `${file}.part`;
    for (const name of fs.readdirSync(this.dir)) if (name !== rel.name) fs.rmSync(path.join(this.dir, name), { recursive: true, force: true });
    this.set({ status: 'downloading', progress: 0 });
    if (!await this.verified(file, rel)) {
      const res = await this.fetch(rel.url, { headers });
      if (!res.ok || !res.body) throw new Error(`Download failed: HTTP ${res.status}`);
      let got = 0, last = 0;
      const body = Readable.fromWeb(res.body);
      body.on('data', d => { got += d.length; if (Date.now() - last > 300) { last = Date.now(); this.set({ progress: got / rel.size }); } });
      await pipeline(body, fs.createWriteStream(part));
      if (!await this.verified(part, rel)) { fs.rmSync(part, { force: true }); throw new Error('The downloaded update is damaged. It will be tried again later.'); }
      fs.renameSync(part, file);
    }
    this.file = file;
    this.set({ status: 'ready', progress: 1 });
  }
  async verified(file, rel) {
    if (fs.statSync(file, { throwIfNoEntry: false })?.size !== rel.size) return false;
    const hash = createHash('sha256');
    await pipeline(fs.createReadStream(file), hash);
    return hash.digest('hex') === rel.sha256;
  }
  // The caller quits the app right after: the installer waits for it to close, replaces it in place and keeps shortcuts.
  install({ relaunch }) {
    if (!this.file || !fs.existsSync(this.file)) throw new Error('The update is not downloaded yet.');
    this.start(this.file, ['/S', '--updated', ...(relaunch ? ['--force-run'] : [])], { detached: true, stdio: 'ignore', windowsHide: true }).unref();
    this.file = null;
  }
}
module.exports = { Updater, cmpVersion, REPO };
