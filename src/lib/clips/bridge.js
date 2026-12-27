'use strict';
const fs = require('node:fs');
const path = require('node:path');
const { setTimeout: delay } = require('node:timers/promises');
const { performance } = require('node:perf_hooks');
const { writeJson } = require('../settings');

class Bridge {
  constructor(dir) {
    this.dir = dir;
    this.seq = 0;
    this.lastSeenStatusSeq = 0;
  }
  readStatus() {
    try {
      const status = JSON.parse(fs.readFileSync(path.join(this.dir, 'status.json'), 'utf8'));
      if (!status || typeof status !== 'object' || Array.isArray(status)) return null;
      if (Number.isSafeInteger(status.seq)) this.lastSeenStatusSeq = Math.max(this.lastSeenStatusSeq, status.seq);
      return status;
    } catch { return null; }
  }
  writeCommand(op, fields) {
    this.readStatus();
    const seq = this.seq = Math.max(Date.now(), this.lastSeenStatusSeq + 1, this.seq + 1);
    writeJson(path.join(this.dir, 'command.json'), { ...fields, op, seq });
    return seq;
  }
  async waitFor(predicate, { timeoutMs = 5000, signal, timeoutMessage = 'Timed out waiting for DemoLabBridge' } = {}) {
    const deadline = performance.now() + timeoutMs;
    for (;;) {
      signal?.throwIfAborted();
      const status = this.readStatus();
      if (predicate(status)) return status;
      const remaining = deadline - performance.now();
      if (remaining <= 0) throw new Error(timeoutMessage);
      await delay(Math.min(50, remaining), undefined, { signal });
    }
  }
  async send(op, fields, { signal } = {}) {
    signal?.throwIfAborted();
    const seq = this.writeCommand(op, fields);
    const status = await this.waitFor(s => Number.isSafeInteger(s?.seq) && s.seq >= seq,
      { signal, timeoutMessage: `DemoLabBridge did not acknowledge ${op}` });
    if (status.error) throw new Error(String(status.error));
    return status;
  }
}

const pluginLoad = 'plugin load demolabbridge';
function insertPluginLoad(text) {
  if (/^[^\S\r\n]*plugin[ \t]+load[ \t]+(?:"demolabbridge"|demolabbridge)[ \t]*(?:\/\/[^\r\n]*)?\r?$/im.test(text)) return text;
  const eol = text.includes('\r\n') ? '\r\n' : '\n';
  return text + (text && !text.endsWith('\n') ? eol : '') + pluginLoad + eol;
}
function parseRconConfig(text) {
  const values = {};
  for (const line of text.split(/\r?\n/)) {
    const m = /^\s*rcon_(password|port)\s+(?:"([^"\r\n]*)"|([^\s"]+?))\s*(?:\/\/.*)?$/i.exec(line);
    if (m) values[m[1].toLowerCase()] = m[2] ?? m[3];
  }
  const port = /^\d+$/.test(values.port || '') ? Number(values.port) : 0;
  return { password: values.password || '', port: port > 0 && port <= 65535 ? port : null };
}

async function loadViaRcon(dir) {
  try {
    const { password, port } = parseRconConfig(fs.readFileSync(path.join(dir, 'cfg', 'config.cfg'), 'utf8'));
    if (!password || !port) return;
    const socket = new WebSocket(`ws://127.0.0.1:${port}`);
    await new Promise(resolve => {
      const timer = setTimeout(() => { try { socket.close(); } catch {} resolve(); }, 3000);
      const done = () => { clearTimeout(timer); resolve(); };
      socket.addEventListener('close', done, { once: true });
      socket.addEventListener('error', () => { try { socket.close(); } catch {} done(); });
      socket.addEventListener('open', () => {
        try {
          socket.send(`rcon_password ${password}`);
          socket.send(pluginLoad);
        } catch { try { socket.close(); } catch {} done(); }
      }, { once: true });
    });
  } catch {}
}

module.exports = { Bridge, insertPluginLoad, parseRconConfig, loadViaRcon };
