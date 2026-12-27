'use strict';
// Manual GPU smoke test. Run after compiling video-test.cpp with the Windows SDK.
// The helper owns only the synthetic render process and a short-lived Windows utility.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { execFileSync } = require('node:child_process');
const { randomBytes } = require('node:crypto');
const { setTimeout: delay } = require('node:timers/promises');
const recorder = require('../../src/lib/clips/recorder');

async function smoke() {
  const root = path.resolve(__dirname, '../..');
  const desktop = 'DemoLab-' + randomBytes(16).toString('hex');
  const config = { capture: 'isolated', resolution: '1920x1080', fps: 60, encoder: 'auto', bitrateMbps: 30,
    video: { desktop, size: '1920x1080', format: 'rgba' } };
  const signal = AbortSignal.timeout(45000);
  const { ffmpeg, encoder } = await recorder.recordingEncoder(recorder.findFfmpeg('', root), config, signal);
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'demolab-dx11-'));
  const host = await recorder.holdHelper(recorder.findHelper(root), ['desktop', desktop,
    path.join(process.env.SystemRoot, 'System32', 'whoami.exe'), path.resolve(process.argv[2])]);
  try {
    await delay(800);
    for (const index of [1, 2]) {
      const raw = path.join(dir, index + '.mkv'), file = raw + '.mp4', thumb = raw + '.jpg';
      const capture = recorder.startCapture(ffmpeg, encoder, config, raw, { signal, maxSeconds: 10 });
      await delay(2700);
      const timing = await capture.stop();
      assert.ok(timing.durationSec >= 2.1);
      await recorder.exportClip(ffmpeg, encoder, raw, { from: 0.1, to: 2.1 }, { file, thumb }, signal);
      const hashes = execFileSync(ffmpeg, ['-v', 'error', '-i', file, '-vf', 'scale=32:18', '-f', 'framemd5', '-'],
        { windowsHide: true, encoding: 'utf8', timeout: 10000 }).split(/\r?\n/).filter(line => line.startsWith('0,'))
        .map(line => line.split(',').at(-1));
      assert.ok(hashes.length >= 119 && new Set(hashes).size > 60);
      console.log(encoder, file, hashes.length, 'frames,', new Set(hashes).size, 'unique');
    }
  } finally { await host.close(); }
}

smoke().catch(error => { console.error(error); process.exitCode = 1; });
