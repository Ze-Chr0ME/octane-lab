'use strict';
const u = require('./util');

const STARVED_BOOST = 20, STARVED_SECONDS = 3, PRESSURE_BIN = 10;
const CEILING_Z = 1850, WALL_X = 3850, WALL_Y = 4950, WALL_Z = 150;
const POWER_GAIN = 40, POWER_WINDOW = 0.3, DRIBBLE_Z = 250, DRIBBLE_GAP = 1.2;

function demoMatrix(m) {
  const attackers = new Map();
  for (const e of u.list(m?.events)) {
    if (e.type !== 'demo' || e.player == null || e.victim == null) continue;
    if (!attackers.has(e.player)) attackers.set(e.player, new Map());
    const victims = attackers.get(e.player);
    victims.set(e.victim, (victims.get(e.victim) ?? 0) + 1);
  }
  return Object.fromEntries([...attackers].map(([id, victims]) => [id, Object.fromEntries(victims)]));
}

function boostEconomy(m) {
  const players = u.list(m?.players), times = u.list(m?.tracks?.t), series = [], starved = [];
  const teams = [0, 1], halves = ['own', 'opp'];
  const pads = teams.flatMap(team => halves.map(half => ({ team, half, big: 0, small: 0 })));
  for (const p of u.list(m?.pickups)) {
    const team = u.player(m, p.player)?.team;
    if (!teams.includes(team)) continue;
    const pos = p.position ?? p.pos ?? p.p;
    const location = p.y ?? pos?.y ?? pos?.[1];
    const y = p.pad != null ? p.pad[1] :
      Number.isFinite(location) ? location : u.car(m, p.player, u.nearest(m, p.t))?.[1];
    if (!Number.isFinite(y)) continue;
    const half = u.orient(y, team) > 0 ? 'opp' : 'own';
    pads[2 * team + halves.indexOf(half)][p.big ? 'big' : 'small']++;
  }
  const end = Math.min(u.replayEnd(m), times.at(-1) ?? -1), from = [null, null];
  const close = (team, to) => {
    if (from[team] != null && to - from[team] >= STARVED_SECONDS) starved.push({ team, from: from[team], to });
    from[team] = null;
  };
  let i = 0;
  for (let t = Math.ceil(times[0] ?? 0); t <= end; t++) {
    while (i + 1 < times.length && Math.abs(times[i + 1] - t) < Math.abs(times[i] - t)) i++;
    const sum = [0, 0], count = [0, 0];
    for (const p of players) {
      const boost = m.tracks.cars?.[p.id]?.boost?.[i];
      if (!teams.includes(p.team) || !Number.isFinite(boost) || !u.car(m, p.id, i)) continue;
      sum[p.team] += boost; count[p.team]++;
    }
    const avg = teams.map(team => count[team] ? sum[team] / count[team] : null);
    series.push({ t, avg });
    for (const team of teams) {
      if (avg[team] != null && avg[team] < STARVED_BOOST) from[team] ??= t;
      else close(team, t);
    }
  }
  for (const team of teams) close(team, end);
  starved.sort((a, b) => a.from - b.from || a.team - b.team);
  return { series, pads, stolenBig: teams.map(team => pads[2 * team + 1].big), starved };
}

function pressure(m) {
  const end = u.replayEnd(m), times = u.list(m?.tracks?.t);
  const bins = Array.from({ length: Math.ceil(end / PRESSURE_BIN) }, (_, i) => ({
    t0: i * PRESSURE_BIN, t1: Math.min((i + 1) * PRESSURE_BIN, end), share: [0, 0]
  }));
  const totals = bins.map(() => 0);
  for (let i = 0; i < times.length && bins.length; i++) {
    if (times[i] < 0 || times[i] > end) continue;
    const pos = u.ball(m, i);
    if (!pos) continue;
    const index = Math.min(bins.length - 1, Math.floor(times[i] / PRESSURE_BIN));
    totals[index]++;
    // Center-line samples are present but in neither attacking half.
    if (pos[1] !== 0) bins[index].share[pos[1] > 0 ? 0 : 1]++;
  }
  for (let i = 0; i < bins.length; i++) bins[i].share = bins[i].share.map(n => u.ratio(n, totals[i]));
  const markers = u.sorted([
    ...u.list(m?.goals).map(g => ({ t: g.t, kind: 'goal', team: g.team })),
    ...u.list(m?.events).filter(e => e.type === 'shot').map(e => ({ t: e.t, kind: 'shot', team: u.player(m, e.player)?.team ?? null }))
  ]);
  return { bins, markers };
}

function touchKind([x, y, z]) {
  if (z > CEILING_Z) return 'ceiling';
  if (z > WALL_Z && (Math.abs(x) > WALL_X || Math.abs(y) > WALL_Y)) return 'wall';
  return z > u.THRESHOLDS.aerial ? 'aerial' : 'ground';
}

function touchKinds(m) {
  const times = u.list(m?.tracks?.t), list = [];
  const blank = () => ({ ground: 0, wall: 0, ceiling: 0, aerial: 0, power: 0, dribble: 0 });
  const counts = new Map(u.list(m?.players).map(p => [p.id, blank()]));
  const speeds = times.map((t, i) => {
    const dt = t - times[i - 1], before = u.ball(m, i - 1), after = u.ball(m, i);
    return dt > 0 && before && after ? u.dist(before, after) * 0.036 / dt : null;
  });
  let chain = 0, previous = null;
  for (const t of u.sorted(m?.touches)) {
    const i = u.nearest(m, t.t), pos = u.car(m, t.player, i), bp = u.ball(m, i);
    if (t.player == null || !pos) { chain = 0; previous = null; continue; }
    const kind = touchKind(pos);
    // Compare the last completed pre-touch interval with the next measured speeds.
    const before = times[i] > t.t ? i - 1 : i;
    const baseline = speeds[before];
    let power = false;
    for (let j = before + 1; baseline != null && times[j] <= t.t + POWER_WINDOW + 1e-6; j++) {
      if (speeds[j] != null && speeds[j] - baseline + 1e-6 >= POWER_GAIN) { power = true; break; }
    }
    list.push({ t: t.t, player: t.player, kind, power });
    if (!counts.has(t.player)) counts.set(t.player, blank());
    const row = counts.get(t.player);
    row[kind]++; if (power) row.power++;
    const low = bp && bp[2] < DRIBBLE_Z && pos[2] < u.THRESHOLDS.ground;
    const continues = previous?.player === t.player && t.t - previous.t <= DRIBBLE_GAP + 1e-6;
    chain = low ? 1 + (continues ? chain : 0) : 0;
    if (chain === 3) row.dribble++;
    previous = t;
  }
  return { byPlayer: Object.fromEntries(counts), list };
}

module.exports = { demoMatrix, boostEconomy, pressure, touchKinds };
