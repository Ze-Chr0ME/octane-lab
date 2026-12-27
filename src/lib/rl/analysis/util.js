'use strict';
const { GROUND_Z, HIGH_AIR_Z } = require('../field');
const FIELD = Object.freeze({ halfWidth: 4096, halfLength: 5120, height: 2044, supersonic: 2200 });
const THRESHOLDS = Object.freeze({ aerial: 300, highAir: HIGH_AIR_Z, ground: GROUND_Z, longGoal: 4000, multiDemo: 10,
  clipBefore: 7, clipAfter: 3, clutch: 10, snapshotBefore: 2, noBoost: 15, reviewWindow: 3,
  doubleCommit: 800, overcommitWindow: 4, kickoffSample: 1, kickoffGoal: 5 });
const RATING = Object.freeze({ minSeconds: 30, max: 3, scoreWeight: 0.5, impactWeight: 0.5,
  impact: Object.freeze({ goals: 1, assists: 0.75, saves: 0.6, shots: 0.2, demos: 0.1 }) });
const list = a => Array.isArray(a) ? a : [];
const num = n => Number.isFinite(n) ? n : 0;
const ratio = (a, b) => b > 0 ? a / b : 0;
const orient = (y, team) => team === 1 ? -y : y;
const dist = (a, b) => Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2]);
function point(a, i) {
  if (!Array.isArray(a)) return null;
  const j = i * 3, x = a[j], y = a[j + 1], z = a[j + 2];
  return Number.isFinite(x) && Number.isFinite(y) && Number.isFinite(z) ? [x, y, z] : null;
}
function nearest(m, t) {
  const ts = list(m?.tracks?.t);
  let best = -1;
  for (let i = 0; i < ts.length; i++) if (best < 0 || Math.abs(ts[i] - t) < Math.abs(ts[best] - t)) best = i;
  return best;
}
const car = (m, id, i) => i < 0 ? null : point(m?.tracks?.cars?.[id]?.p, i);
const ball = (m, i) => i < 0 ? null : point(m?.tracks?.ball, i);
const player = (m, id) => list(m?.players).find(p => p.id === id);
const sorted = a => list(a).slice().sort((a, b) => a.t - b.t || num(a.frame) - num(b.frame));
// Event/track times are replay seconds; header duration is game-clock seconds and must not bound them.
const replayEnd = m => Number.isFinite(m?.replayEnd) ? m.replayEnd : num(list(m?.tracks?.t).at(-1));
function weight(m, i) {
  const ts = list(m?.tracks?.t), end = replayEnd(m);
  return Math.max(0, Math.min(end, ts[i + 1] ?? ts[i] + ratio(1, m?.tracks?.hz || 10)) - Math.max(0, ts[i]));
}
function ranks(m, team, i, teammates = list(m?.players).filter(p => p.team === team)) {
  const present = [];
  for (const p of teammates) {
    const pos = car(m, p.id, i);
    if (pos) present.push({ p, y: orient(pos[1], team) });
  }
  return present.sort((a, b) => a.y - b.y || a.p.id.localeCompare(b.p.id)).map(row => row.p);
}
function sampleRanks(m) {
  const teams = new Map();
  return (team, i) => {
    let entry = teams.get(team);
    if (!entry) {
      entry = { teammates: list(m?.players).filter(p => p.team === team), samples: [] };
      teams.set(team, entry);
    }
    return entry.samples[i] ??= ranks(m, team, i, entry.teammates);
  };
}
module.exports = { replayEnd, FIELD, THRESHOLDS, RATING, list, num, ratio, orient, dist, point, nearest, car, ball, player, sorted, weight, ranks, sampleRanks };
