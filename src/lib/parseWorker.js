'use strict';
const { spawn } = require('node:child_process');
const { isMainThread, parentPort } = require('node:worker_threads');
const { rrrocketPath } = require('./paths');

// Windows may report NTSTATUS values as signed or unsigned exit codes.
const resourceExits = new Set([0xC0000005, 0xC0000017, 0xC0000044, 0xC000009A, 0xC00000FD, 0xC000012D]);

function runParser(exe, file, spawnProcess = spawn) {
  return new Promise((resolve, reject) => {
    const child = spawnProcess(exe, ['-n', file], { windowsHide: true, stdio: ['ignore', 'pipe', 'pipe'] });
    const chunks = []; let bytes = 0, stderr = '', overflow = false, memoryError = false;
    const timer = setTimeout(() => { child.kill(); reject(new Error('Replay parser timed out')); }, 120000);
    child.stdout.on('data', chunk => {
      bytes += chunk.length;
      if (bytes > 256 * 1024 * 1024) { overflow = true; child.kill(); }
      else chunks.push(chunk);
    });
    child.stderr.on('data', chunk => {
      const output = stderr + chunk;
      memoryError ||= /memory allocation|out of memory/i.test(output);
      stderr = output.slice(-8000);
    });
    child.once('error', error => { clearTimeout(timer); reject(error); });
    child.once('close', (code, signal) => {
      clearTimeout(timer);
      if (overflow) reject(new Error('Replay parser output exceeded 256 MB'));
      else if (code !== 0 || signal) reject(Object.assign(new Error(`rrrocket exited ${signal || code}: ${stderr}`),
        { permanent: !signal && code != null && !resourceExits.has(code >>> 0) && !memoryError }));
      else resolve(Buffer.concat(chunks).toString('utf8'));
    });
  });
}
function headerSummary(m) {
  return Object.fromEntries(['id', 'guid', 'map', 'date', 'matchType', 'playlist', 'teamSize', 'duration', 'overtime', 'score', 'winner', 'players'].map(k => [k, m[k]]));
}
async function parseReplay({ file, parserPath }, deps = {}) {
  const extractor = deps.extractor || require('./rl/extract');
  const json = await (deps.runParser || runParser)(parserPath || rrrocketPath(), file);
  let model;
  try {
    model = extractor.extract(JSON.parse(json), { file });
    if (typeof model.id !== 'string' || !/^[0-9a-f]{32}$/i.test(model.id)) throw new Error('Replay has no valid header Id');
  } catch (error) { error.permanent = true; throw error; }
  model.id = model.id.toUpperCase();
  return { id: model.id, modelV: extractor.MODEL_VERSION, summary: headerSummary(model), model };
}
if (!isMainThread) parentPort.on('message', async task => {
  try { parentPort.postMessage({ ok: true, value: await parseReplay(task) }); }
  catch (error) { parentPort.postMessage({ ok: false, error: error.message || String(error), permanent: !!error.permanent }); }
});
module.exports = { runParser, parseReplay, headerSummary };
