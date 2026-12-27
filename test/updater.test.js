'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { createHash } = require('node:crypto');
const { Updater, cmpVersion } = require('../src/lib/updater');

const setup = Buffer.from('installer'), good = 'sha256:' + createHash('sha256').update(setup).digest('hex');
function fixture(t, { tag = 'v1.10.0', digest = good, installed = true } = {}) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'rl-updater-test-')); t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  const starts = [], dir = path.join(root, 'updates');
  const release = { tag_name: tag, body: 'Notes', assets: [{ name: 'notes.txt' }, { name: 'Octane-Lab-Setup-1.10.0.exe', size: setup.length, digest, browser_download_url: 'https://github.com/x.exe' }] };
  const updater = new Updater({ dir, version: '1.9.0', installed, fetch: async url => (url.endsWith('.exe') ? new Response(setup) : Response.json(release)),
    start: (file, args) => { starts.push([path.basename(file), args]); return { unref() {} }; } });
  return { updater, starts, dir };
}

test('versions compare by number', () => {
  assert.ok(cmpVersion('v1.10.0', '1.9.7') > 0); assert.ok(cmpVersion('1.0', '1.0.1') < 0); assert.equal(cmpVersion('v2.0.0', '2.0'), 0);
});
test('a newer release is downloaded, verified and run silently', async t => {
  const { updater, starts, dir } = fixture(t);
  const state = await updater.check();
  assert.deepEqual([state.status, state.latest, state.notes], ['ready', '1.10.0', 'Notes']);
  assert.deepEqual(fs.readdirSync(dir), ['Octane-Lab-Setup-1.10.0.exe']);
  updater.install({ relaunch: true });
  assert.deepEqual(starts, [['Octane-Lab-Setup-1.10.0.exe', ['/S', '--updated', '--force-run']]]);
  assert.throws(() => updater.install({ relaunch: false }), /not downloaded/); // the quit must not start a second installer
});
for (const [name, digest] of [['damaged', 'sha256:' + '0'.repeat(64)], ['unlisted checksum', null]]) test('an installer is never run: ' + name, async t => {
  const { updater, starts, dir } = fixture(t, { digest });
  assert.equal((await updater.check()).status, 'error');
  assert.throws(() => updater.install({ relaunch: true }), /not downloaded/);
  assert.deepEqual(starts, []);
  assert.deepEqual(fs.existsSync(dir) ? fs.readdirSync(dir) : [], []);
});
test('the current version and source copies download nothing', async t => {
  assert.equal((await fixture(t, { tag: 'v1.9.0' }).updater.check()).status, 'current');
  const source = fixture(t, { installed: false });
  assert.equal((await source.updater.check()).status, 'available');
  assert.equal(fs.existsSync(source.dir), false);
});
