'use strict';
const { Worker, isMainThread, parentPort, workerData } = require('node:worker_threads');
const { execFile } = require('node:child_process');
const { promisify } = require('node:util');

function readReplayFrames(exe, file, signal) {
  signal.throwIfAborted();
  return new Promise((resolve, reject) => {
    const worker = new Worker(__filename, { workerData: { exe, file } });
    let result, failure;
    const abort = () => worker.postMessage('abort');
    signal.addEventListener('abort', abort, { once: true });
    worker.once('message', value => { result = value; });
    worker.once('error', error => { failure = error; });
    worker.once('exit', code => {
      signal.removeEventListener('abort', abort);
      if (signal.aborted) reject(signal.reason);
      else if (result?.error) reject(new Error(result.error));
      else if (code === 0 && result) resolve(result);
      else reject(failure || new Error(`Replay frame worker exited with code ${code}`));
    });
  });
}

async function parseFrames({ exe, file }) {
  const controller = new AbortController();
  parentPort.once('message', () => controller.abort());
  try {
    const { stdout } = await promisify(execFile)(exe, ['-n', file],
      { windowsHide: true, maxBuffer: 256 * 1024 * 1024, timeout: 120000, signal: controller.signal });
    const replay = JSON.parse(stdout), replayId = replay.properties?.Id;
    const frameTimes = replay.network_frames?.frames?.map(frame => frame.time);
    if (typeof replayId !== 'string' || !frameTimes?.length || !frameTimes.every(Number.isFinite)) {
      throw new Error('Replay has no valid ID or network frame timing');
    }
    parentPort.postMessage({ replayId, frameTimes });
  } catch (error) {
    parentPort.postMessage({ error: error.killed ? 'Replay parser timed out or exceeded its output limit' : error.message });
  } finally { parentPort.close(); }
}
if (!isMainThread) void parseFrames(workerData);
module.exports = { readReplayFrames };
