'use strict';
const { spawn, execFile } = require('node:child_process');
const fs = require('node:fs');
const path = require('node:path');
const net = require('node:net');

const MIN_FREE_BYTES = 5 * 1024 ** 3;
const ENCODERS = {
  h264_nvenc: { filter: null,
    record: mbps => ['-c:v', 'h264_nvenc', '-preset', 'p4', '-rc', 'vbr', '-cq', '23', '-b:v', `${mbps}M`, '-maxrate', `${Math.round(mbps * 1.5)}M`, '-bufsize', `${mbps * 2}M`],
    clip: ['-c:v', 'h264_nvenc', '-preset', 'p5', '-rc', 'vbr', '-cq', '21', '-b:v', '0'] },
  // Some AMD cards refuse the BGRA frames that window capture leaves on the graphics card (SubmitInput error 18).
  h264_amf: { filter: 'hwdownload,format=bgra,format=nv12',
    record: mbps => ['-c:v', 'h264_amf', '-quality', 'speed', '-rc', 'vbr_peak', '-b:v', `${mbps}M`, '-maxrate', `${Math.round(mbps * 1.5)}M`],
    clip: ['-c:v', 'h264_amf', '-quality', 'quality', '-rc', 'cqp', '-qp_i', '20', '-qp_p', '22'] },
  h264_qsv: { filter: 'hwmap=derive_device=qsv,format=qsv',
    record: mbps => ['-c:v', 'h264_qsv', '-preset', 'veryfast', '-b:v', `${mbps}M`, '-maxrate', `${Math.round(mbps * 1.5)}M`],
    clip: ['-c:v', 'h264_qsv', '-global_quality', '21'] },
  libx264: { filter: 'hwdownload,format=bgra',
    record: mbps => ['-c:v', 'libx264', '-preset', 'veryfast', '-crf', '23', '-maxrate', `${Math.round(mbps * 1.5)}M`, '-bufsize', `${mbps * 2}M`, '-pix_fmt', 'yuv420p'],
    clip: ['-c:v', 'libx264', '-preset', 'veryfast', '-crf', '20', '-pix_fmt', 'yuv420p'] }
};
const captureInput = (outputIdx, fps) => ['-f', 'lavfi', '-i', `ddagrab=output_idx=${outputIdx}:framerate=${fps}:draw_mouse=0`];
// Background mode: Windows Graphics Capture of the game window only, so other windows may cover it
// (it must not be minimized). Matching exe AND title avoids helper windows; width/height -2 keep H.264 dimensions even. The window delivers frames as it presents them, hence the constant-rate output.
const windowInput = fps => ['-f', 'lavfi', '-i', `gfxcapture=window_exe=(?i)^rocketleague:window_title=(?i)^rocket league:capture_cursor=0:width=-2:height=-2:max_framerate=${fps}`];
function sourceInput({ capture, outputIdx, video }, fps) {
  if (capture === 'screen') return captureInput(outputIdx, fps);
  if (capture !== 'isolated') return windowInput(fps);
  if (!/^DemoLab-[a-f0-9]{32}$/.test(video?.desktop) || !/^\d{3,4}x\d{3,4}$/.test(video.size) ||
      !['bgra', 'rgba'].includes(video.format)) throw new Error('Hidden desktop video unavailable');
  return ['-use_wallclock_as_timestamps', '1', '-f', 'rawvideo', '-pixel_format', video.format,
    '-video_size', video.size, '-framerate', String(fps), '-i', '\\\\.\\pipe\\' + video.desktop];
}
const captureVideo = (encoder, mbps, raw) => [...(raw ? ['-vf', 'format=yuv420p'] : encoder.filter ? ['-vf', encoder.filter] : []), ...encoder.record(mbps)];
const common = ['-hide_banner', '-loglevel', 'error'];
const isFile = file => { try { return fs.statSync(file).isFile(); } catch { return false; } };

function pathFfmpeg() {
  return (process.env.PATH || '').split(path.delimiter).map(dir => dir.replace(/^"|"$/g, ''))
    .filter(dir => path.isAbsolute(dir)).map(dir => path.join(dir, 'ffmpeg.exe')).find(isFile);
}
function findFfmpeg(custom, appDir, resourcesPath = process.resourcesPath) {
  const candidates = [custom, path.join(appDir, 'build', 'ffmpeg', 'ffmpeg.exe'),
    resourcesPath && path.join(resourcesPath, 'ffmpeg', 'ffmpeg.exe'),
    pathFfmpeg()];
  return candidates.filter(Boolean).map(p => path.resolve(p)).find(isFile) || null;
}
function checkDisk(dir) {
  const { bavail, bsize } = fs.statfsSync(dir, { bigint: true });
  if (bavail * bsize < BigInt(MIN_FREE_BYTES)) throw new Error('Less than 5 GB free: recording not started');
}

function startProcess(bin, args, { signal, onStdout, timeoutMs } = {}) {
  signal?.throwIfAborted();
  const proc = spawn(bin, args, { windowsHide: true, stdio: [onStdout ? 'pipe' : 'ignore', onStdout ? 'pipe' : 'ignore', 'pipe'] });
  const kill = () => proc.kill();
  let stderr = '', failure, timer;
  proc.stdin?.on('error', () => {});
  if (onStdout) proc.stdout.on('data', onStdout);
  proc.stderr.on('data', chunk => { stderr = (stderr + chunk).slice(-4000); });
  proc.on('error', error => { failure ??= error.message; });
  signal?.addEventListener('abort', kill, { once: true });
  if (timeoutMs) timer = setTimeout(() => { failure = 'timed out'; kill(); }, timeoutMs);
  const done = new Promise(resolve => proc.once('close', code => {
    clearTimeout(timer);
    signal?.removeEventListener('abort', kill);
    resolve(failure || (code === 0 ? null : stderr.trim().split(/\r?\n/).slice(-2).join(' ') || `ffmpeg exited with code ${code}`));
  }));
  return { proc, kill, done };
}
async function pickEncoder(ffmpeg, { encoder, outputIdx, capture, resolution }, signal) {
  const raw = capture === 'isolated';
  const input = raw ? ['-f', 'lavfi', '-i', 'color=size=' + resolution + ':rate=30'] : captureInput(outputIdx, 30);
  const order = encoder === 'auto' ? Object.keys(ENCODERS) : [encoder];
  const errors = [];
  for (const name of order) {
    if (!Object.hasOwn(ENCODERS, name)) throw new Error(`Unknown video encoder: ${name}`);
    const error = await startProcess(ffmpeg, [...common, ...input,
      ...captureVideo(ENCODERS[name], 8, raw), '-frames:v', '10', '-f', 'null', '-'], { signal, timeoutMs: 20000 }).done;
    signal.throwIfAborted();
    if (!error) return name;
    errors.push(`${name}: ${error}`);
  }
  throw new Error(`No working video encoder (${errors.join('; ')})`);
}
async function recordingEncoder(ffmpeg, c, signal) {
  // A bundled FFmpeg may require a newer NVENC driver than the installed FFmpeg.
  // Raw frames do not require the bundled Windows Graphics Capture filter.
  if (c.capture === 'isolated' && !c.ffmpegPath && ['auto', 'h264_nvenc'].includes(c.encoder)) {
    const installed = pathFfmpeg();
    if (installed && installed.toLowerCase() !== ffmpeg.toLowerCase()) {
      try {
        const encoder = await pickEncoder(installed, { ...c, encoder: 'h264_nvenc' }, signal);
        return { ffmpeg: installed, encoder };
      } catch { signal.throwIfAborted(); }
    }
  }
  return { ffmpeg, encoder: await pickEncoder(ffmpeg, c, signal) };
}
const findHelper = appDir => [path.join(appDir, 'vendor', 'helper', 'rl-helper.exe')].find(isFile) || null;
function gameDevice(exe, { run = execFile } = {}) {
  return new Promise((resolve, reject) => run(exe, ['game-device', 'RocketLeague.exe'], { windowsHide: true, timeout: 5000 },
    (error, stdout, stderr) => {
      const device = String(stdout || '').trim();
      if (error || !device) reject(new Error(String(stderr || '').trim() || error?.message || 'No Rocket League audio device found'));
      else resolve(device);
    }));
}
function playbackDevices(exe) {
  return new Promise(resolve => execFile(exe, ['devices'], { windowsHide: true, timeout: 5000 }, (error, stdout) => {
    if (error) return resolve([]);
    const devices = stdout.split(/\r?\n/).map(line => line.split('\t')).filter(([id, name]) => id && name);
    resolve(devices);
  }));
}
// Runs a long-lived rl-helper mode (mute, mute-game, bury, desktop) until close(); the helper undoes its change when its stdin closes,
// which also happens if DemoLab dies.
function holdHelper(exe, args, { start = spawn, timeoutMs = 5000 } = {}) {
  const proc = start(exe, args, { windowsHide: true, stdio: ['pipe', 'ignore', 'pipe'] });
  proc.stdin.on('error', () => {});
  const exited = new Promise(resolve => proc.once('close', resolve));
  const close = async () => {
    proc.stdin.end();
    const timeout = setTimeout(() => proc.kill(), 3000).unref();
    await exited;
    clearTimeout(timeout);
  };
  return new Promise((resolve, reject) => {
    let text = '';
    const timer = setTimeout(() => { proc.kill(); reject(new Error(`rl-helper ${args[0]}: no answer`)); }, timeoutMs);
    proc.stderr.on('data', chunk => {
      text += chunk;
      const ready = args[0] === 'desktop' ? /^isolated\r?$/m : /^(muted|burying|watching)\r?$/m;
      if (ready.test(text)) { clearTimeout(timer); resolve({ close, exited }); }
    });
    proc.once('error', error => { clearTimeout(timer); reject(error); });
    proc.once('close', code => { clearTimeout(timer); reject(new Error(`rl-helper ${args[0]}: ${text.trim() || `exited with code ${code}`}`)); });
  });
}
// Game sound: rl-helper records what `device` plays using WASAPI loopback.
// ffmpeg's stdin carries the stop key, so the PCM reaches ffmpeg through a named pipe. Data before ffmpeg
// connects is dropped, keeping audio in step.
async function startLoopback(exe, device = '-', { start = spawn, timeoutMs = 5000 } = {}) {
  const proc = start(exe, ['loopback', device], { windowsHide: true, stdio: ['ignore', 'pipe', 'pipe'] });
  const pipe = `\\\\.\\pipe\\demolab-audio-${process.pid}-${Date.now()}`;
  let socket = null, server = null;
  let frameBytes = 0, bytesSeen = 0, ended = false, clientReady = false;
  const close = () => { server?.close(); socket?.destroy(); proc.kill(); };
  proc.stdout.on('data', chunk => {
    const offset = bytesSeen;
    bytesSeen += chunk.length;
    if (!socket || socket.destroyed) return;
    const skip = (frameBytes - offset % frameBytes) % frameBytes;
    if (!clientReady && chunk.length <= skip) return;
    // No backpressure: when ffmpeg stalls on a slow video encoder, pausing here would block the helper, overflow
    // WASAPI's loopback buffer and drop audio, putting the sound ahead of the picture. Queue in memory instead.
    socket.write(clientReady ? chunk : chunk.subarray(skip));
    clientReady = true;
  });
  proc.stdout.on('end', () => { ended = true; socket?.end(); });
  try {
    const { rate, channels } = await new Promise((resolve, reject) => {
      let text = '';
      const timer = setTimeout(() => reject(new Error('no audio format reported')), timeoutMs);
      proc.stderr.on('data', chunk => {
        text += chunk;
        const m = /^(\d+) (\d+)\r?\n/.exec(text);
        if (m) { frameBytes = 4 * +m[2]; clearTimeout(timer); resolve({ rate: +m[1], channels: +m[2] }); }
      });
      proc.once('error', error => { clearTimeout(timer); reject(error); });
      proc.once('close', code => { clearTimeout(timer); reject(new Error(text.trim() || `exited with code ${code}`)); });
    });
    server = net.createServer(client => {
      client.on('error', () => {});
      if (socket || ended) { client.destroy(); return; }
      socket = client;
    });
    await new Promise((resolve, reject) => { server.once('error', reject); server.listen(pipe, resolve); });
    return { input: ['-f', 'f32le', '-ar', String(rate), '-ac', String(channels), '-thread_queue_size', '4096', '-i', pipe], close };
  } catch (error) {
    close();
    throw new Error(`Game sound capture failed: ${error.message}`);
  }
}
// `loopback`: from startLoopback, or null. Without it, the dshow `audioDevice` (a microphone) is used when set.
function startCapture(ffmpeg, encoder, config, file, { signal, maxSeconds, loopback = null }) {
  const { outputIdx, fps, bitrateMbps, audioDevice } = config;
  const audio = loopback ? loopback.input : audioDevice ? ['-f', 'dshow', '-audio_buffer_size', '50', '-i', `audio=${audioDevice}`] : [];
  const args = [...common, '-nostats', '-progress', 'pipe:1', ...sourceInput(config, fps), ...audio,
    '-map', '0:v', ...(audio.length ? ['-map', '1:a', '-ac', '2', '-ar', '48000', '-c:a', 'aac', '-b:a', '160k'] : []),
    ...captureVideo(ENCODERS[encoder], bitrateMbps, config.capture === 'isolated'), '-fps_mode', 'cfr', '-r', String(fps), '-g', String(fps), '-t', String(maxSeconds), '-n', file];
  const timing = { startedAt: Infinity, durationSec: 0 };
  let buffer = '';
  const { proc, kill, done: ffmpegDone } = startProcess(ffmpeg, args, { signal, onStdout: chunk => {
    buffer += chunk;
    const lines = buffer.split(/\r?\n/);
    buffer = lines.pop();
    for (const line of lines) {
      const m = /^out_time_us=(\d+)$/.exec(line);
      if (!m || +m[1] <= 0) continue;
      timing.startedAt = Math.min(timing.startedAt, Date.now() - +m[1] / 1000);
      timing.durationSec = Math.max(timing.durationSec, +m[1] / 1e6);
    }
  } });
  const done = ffmpegDone.finally(() => loopback?.close());
  return { kill, done, async stop() {
    proc.stdin.end('q');
    const timer = setTimeout(kill, 6000);
    const error = await done;
    clearTimeout(timer);
    signal.throwIfAborted();
    if (error) throw new Error(`Screen capture failed: ${error}`);
    if (!Number.isFinite(timing.startedAt)) throw new Error('ffmpeg captured no usable video');
    return timing;
  } };
}
async function exportClip(ffmpeg, encoder, raw, { from, to }, { file, thumb }, signal, { normalizeAudio = false } = {}) {
  const duration = to - from;
  const audio = normalizeAudio
    ? ['-af', 'loudnorm=I=-18:TP=-2:LRA=11,aresample=48000', '-c:a', 'aac', '-b:a', '160k']
    : ['-c:a', 'copy'];
  const error = await startProcess(ffmpeg, [...common, '-ss', String(from), '-i', raw, '-t', String(duration),
    '-map', '0:v:0', '-map', '0:a:0?', ...ENCODERS[encoder].clip, ...audio,
    '-movflags', '+faststart', '-n', file], { signal, timeoutMs: 120000 }).done;
  signal.throwIfAborted();
  if (error) throw new Error(`Clip encode failed: ${error}`);
  const thumbError = await startProcess(ffmpeg, [...common, '-ss', String(duration / 2), '-i', file,
    '-frames:v', '1', '-vf', 'scale=480:-2', '-update', '1', '-n', thumb], { signal, timeoutMs: 20000 }).done;
  signal.throwIfAborted();
  if (thumbError || !isFile(thumb)) throw new Error(`Clip thumbnail failed: ${thumbError || 'no frame written'}`);
}

module.exports = { recordingEncoder, sourceInput, findHelper, gameDevice, playbackDevices, holdHelper, startLoopback, findFfmpeg, checkDisk, pickEncoder, startCapture, exportClip };
