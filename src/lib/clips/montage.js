'use strict';
const fs = require('node:fs');
const path = require('node:path');
const { randomUUID } = require('node:crypto');
const { execFile, spawn } = require('node:child_process');
const { promisify } = require('node:util');
const { findFfmpeg } = require('./recorder');

const exec = promisify(execFile);
const common = ['-hide_banner', '-loglevel', 'error', '-nostdin'];
const audioKbps = 128;
// Match the recorder's preference order with probes that use no capture device.
const encoders = {
  h264_nvenc: ['-preset', 'p5', '-rc', 'vbr', '-cq', '21', '-b:v', '0'],
  h264_amf: ['-quality', 'quality', '-rc', 'cqp', '-qp_i', '20', '-qp_p', '22'],
  h264_qsv: ['-global_quality', '21'],
  libx264: ['-preset', 'veryfast', '-crf', '20']
};

function montageFilename(name, createdAt) {
  const cleaned = name.replace(/[<>:"/\\|?*\x00-\x1f]/g, '_').trim().slice(0, 100).replace(/[. ]+$/, '');
  if (!cleaned) return `Montage ${createdAt.slice(0, 10)}`;
  return /^(?:con|prn|aux|nul|com[1-9¹²³]|lpt[1-9¹²³])(?:\.|$)/i.test(cleaned) ? `_${cleaned}` : cleaned;
}

function montageEntry({ id, file, thumb, name, clips, duration, createdAt }) {
  const title = name || 'Montage';
  const maps = clips.flatMap(c => String(c.map || '').split(',').map(m => m.trim()).filter(Boolean));
  return { id, kind: 'montage', file, thumb, title, map: [...new Set(maps)].join(', '), tags: [title],
    duration, score: null, createdAt, parts: clips.map(c => c.id) };
}

function videoBitrate(mb, duration, audio) {
  if (!Number.isFinite(mb) || mb <= 0) return 0;
  const kbps = Math.floor(mb * 8000 * .98 / duration - (audio ? audioKbps : 0));
  if (kbps < 1) throw new Error('Size target is too small for this montage');
  return kbps;
}

function montageFilter(parts) {
  const { width, height, fps } = parts[0];
  const audio = parts.some(p => p.audio);
  const filters = [], inputs = [];
  for (const [i, part] of parts.entries()) {
    filters.push(`[${i}:v:0]setpts=PTS-STARTPTS,scale=${width}:${height}:force_original_aspect_ratio=decrease:force_divisible_by=2,pad=${width}:${height}:(ow-iw)/2:(oh-ih)/2,setsar=1,fps=${fps},format=yuv420p[v${i}]`);
    inputs.push(`[v${i}]`);
    if (audio) {
      const source = part.audio
        ? `[${i}:a:0]asetpts=PTS-STARTPTS,aresample=48000,aformat=sample_fmts=fltp:channel_layouts=stereo,apad`
        : 'anullsrc=r=48000:cl=stereo';
      filters.push(`${source},atrim=duration=${part.duration}[a${i}]`);
      inputs.push(`[a${i}]`);
    }
  }
  filters.push(`${inputs.join('')}concat=n=${parts.length}:v=1:a=${+audio}[v]${audio ? '[a]' : ''}`);
  return { graph: filters.join(';'), audio };
}

async function probeClip(ffprobe, clip) {
  try {
    const { stdout } = await exec(ffprobe, ['-v', 'error', '-protocol_whitelist', 'file', '-show_entries',
      'stream=codec_type,width,height,avg_frame_rate,r_frame_rate,duration:format=duration', '-of', 'json', clip.file],
    { windowsHide: true, timeout: 20000 });
    const { streams, format } = JSON.parse(stdout);
    const v = streams.find(s => s.codec_type === 'video');
    const fps = [v?.avg_frame_rate, v?.r_frame_rate].find(r => /^[1-9]\d*\/[1-9]\d*$/.test(r));
    const duration = [+v?.duration, +format?.duration].find(n => Number.isFinite(n) && n > 0);
    if (!fps || !duration || v.width < 2 || v.height < 2) throw new Error('Missing video metadata');
    return { width: v.width - v.width % 2, height: v.height - v.height % 2, fps, duration,
      audio: streams.some(s => s.codec_type === 'audio') };
  } catch (error) {
    throw new Error(`Cannot read clip "${clip.title || clip.id}": ${error.message}`);
  }
}

async function pickEncoder(ffmpeg, preference, { width, height, fps }, kbps) {
  const order = preference === 'auto' ? Object.keys(encoders) : [preference];
  const errors = [];
  for (const name of order) {
    if (!Object.hasOwn(encoders, name)) throw new Error(`Unknown video encoder: ${name}`);
    const rateControl = name === 'h264_amf' ? ['-rc', 'vbr_peak', '-maxrate', `${kbps}k`] : [];
    const args = ['-c:v', name, ...(kbps ? [...rateControl, '-b:v', `${kbps}k`] : encoders[name]), '-pix_fmt', 'yuv420p'];
    try {
      await exec(ffmpeg, [...common, '-f', 'lavfi', '-i', `testsrc2=size=${width}x${height}:rate=${fps}`,
        ...args, '-frames:v', '10', '-f', 'null', '-'], { windowsHide: true, timeout: 20000 });
      return args;
    } catch (error) { errors.push(`${name}: ${error.stderr?.trim().split(/\r?\n/).pop() || error.message}`); }
  }
  throw new Error(`No working video encoder (${errors.join('; ')})`);
}

function encode(ffmpeg, args, duration, update) {
  return new Promise((resolve, reject) => {
    const proc = spawn(ffmpeg, [...common, '-progress', 'pipe:1', ...args],
      { windowsHide: true, stdio: ['ignore', 'pipe', 'pipe'] });
    let buffer = '', stderr = '', progress = 0;
    proc.stdout.setEncoding('utf8').on('data', chunk => {
      const lines = (buffer + chunk).split(/\r?\n/);
      buffer = lines.pop();
      for (const line of lines) {
        const match = /^out_time_us=(\d+)$/.exec(line);
        if (!match) continue;
        const next = Math.min(.99, +match[1] / 1e6 / duration);
        if (next > progress) update({ progress: progress = next });
      }
    });
    proc.stderr.on('data', chunk => { stderr = (stderr + chunk).slice(-4000); });
    proc.on('error', reject);
    proc.on('close', code => code === 0 ? resolve() : reject(new Error(`Montage encode failed: ${stderr.trim() || `ffmpeg exited with code ${code}`}`)));
  });
}

let running = false;
const isMontageRunning = () => running;
async function createMontage(clipper, ids, name, opts, update) {
  clipper.ensureEnabled();
  if (running) throw new Error('A montage is already running');
  running = true;
  let file, thumb;
  try {
    const index = new Map(clipper.index.list().map(c => [c.id, c]));
    const clips = (Array.isArray(ids) ? ids : []).map(id => index.get(id)).filter(Boolean);
    if (clips.length < 2) throw new Error('Choose at least two available clips');
    const c = clipper.settings.get().clips, { outputDir } = clipper.paths(c);
    const ffmpeg = findFfmpeg(c.ffmpegPath, clipper.appDir);
    if (!ffmpeg) throw new Error('ffmpeg not found. Set its path in Settings.');
    const siblingProbe = path.join(path.dirname(ffmpeg), 'ffprobe.exe');
    const bundled = findFfmpeg('', clipper.appDir);
    const ffprobe = [siblingProbe, bundled && path.join(path.dirname(bundled), 'ffprobe.exe')]
      .find(p => p && fs.statSync(p, { throwIfNoEntry: false })?.isFile());
    if (!ffprobe) throw new Error('ffprobe not found. Install it alongside ffmpeg.');
    update({ progress: 0 });
    const parts = [];
    for (const clip of clips) parts.push(await probeClip(ffprobe, clip));
    const duration = parts.reduce((sum, part) => sum + part.duration, 0);
    const { graph, audio } = montageFilter(parts);
    const encoder = await pickEncoder(ffmpeg, c.encoder, parts[0], videoBitrate(Number(opts?.mb), duration, audio));
    fs.mkdirSync(outputDir, { recursive: true });
    const id = randomUUID(), createdAt = new Date().toISOString();
    name = typeof name === 'string' ? name.trim() : '';
    const base = path.join(outputDir, `${montageFilename(name, createdAt)} - ${id}`);
    file = `${base}.mp4`;
    thumb = `${base}.jpg`;
    await encode(ffmpeg, [...clips.flatMap(clip => ['-protocol_whitelist', 'file', '-i', clip.file]),
      '-filter_complex', graph, '-map', '[v]', ...(audio ? ['-map', '[a]', '-c:a', 'aac', '-b:a', `${audioKbps}k`] : []),
      ...encoder, '-movflags', '+faststart', '-n', file], duration, update);
    await exec(ffmpeg, [...common, '-ss', String(duration / 2), '-i', file, '-frames:v', '1',
      '-vf', 'scale=480:-2', '-update', '1', '-n', thumb], { windowsHide: true, timeout: 20000 });
    if (!fs.existsSync(thumb)) throw new Error('Montage thumbnail failed: no frame written');
    const entry = montageEntry({ id, file, thumb, name, clips, duration, createdAt: new Date().toISOString() });
    clipper.index.add(entry);
    file = thumb = undefined;
    update({ progress: 1 });
    return entry;
  } finally {
    running = false;
    for (const target of [file, thumb]) {
      if (target) { try { fs.rmSync(target, { force: true }); } catch {} }
    }
  }
}

module.exports = { createMontage, isMontageRunning, montageFilter, videoBitrate, montageFilename, montageEntry };
