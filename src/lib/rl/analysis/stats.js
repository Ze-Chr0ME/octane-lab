'use strict';
const u = require('./util');
function playerStats(m, p, rankAt = (team, i) => u.ranks(m, team, i)) {
  const track = m?.tracks?.cars?.[p.id] || {}, full = m?.full?.[p.id] || {};
  const times = u.list(m?.tracks?.t);
  const needsDistance = full.distance == null, needsSpeed = full.timeSupersonic == null;
  let time = 0, boostSum = 0, boostN = 0, zero = 0, max = 0, ss = 0, ground = 0, low = 0, high = 0;
  let distance = 0, travelTime = 0, def = 0, mid = 0, off = 0, behind = 0, ahead = 0, last = 0, first = 0, ballDist = 0, ballN = 0, used = 0;
  let pos = null;
  for (let i = 0; i < times.length; i++) {
    const prev = pos;
    pos = u.point(track.p, i);
    const dt = u.weight(m, i);
    if (!pos || !dt) continue;
    time += dt;
    const b = track.boost?.[i];
    if (Number.isFinite(b)) { boostSum += b; boostN++; if (b === 0) zero += dt; if (b === 100) max += dt; }
    const elapsed = times[i] - times[i - 1];
    let speed = 0;
    if (prev && elapsed > 0) {
      if (needsDistance || (needsSpeed && track.ss?.[i] == null)) {
        const d = u.dist(pos, prev);
        distance += d; travelTime += elapsed; speed = d / elapsed;
      }
      if (full.boostUsed == null && Number.isFinite(b) && Number.isFinite(track.boost?.[i - 1])) used += Math.max(0, track.boost[i - 1] - b);
    }
    if (needsSpeed && (track.ss?.[i] === 1 || (track.ss?.[i] == null && speed >= u.FIELD.supersonic))) ss += dt;
    if (pos[2] < u.THRESHOLDS.ground) ground += dt; else if (pos[2] <= u.THRESHOLDS.highAir) low += dt; else high += dt;
    const y = u.orient(pos[1], p.team), third = u.FIELD.halfLength / 3;
    if (y < -third) def += dt; else if (y > third) off += dt; else mid += dt;
    const bp = u.ball(m, i);
    if (bp) { if (y <= u.orient(bp[1], p.team)) behind += dt; else ahead += dt; ballDist += u.dist(pos, bp); ballN++; }
    const rank = rankAt(p.team, i);
    if (rank[0]?.id === p.id) last += dt;
    if (rank.at(-1)?.id === p.id) first += dt;
  }
  // Positioning percentages use all sampled car-present time (the 10 Hz tracks carry no game-state flag), so they include
  // countdowns and goal replays that the full-rate (Active-only) metrics exclude. Full-rate fallbacks below share that base.
  // Without full-rate metrics, pickup totals estimate nominal pad capacity (100/12), not actual boost gained.
  const pct = n => 100 * u.ratio(n, time), pickups = u.list(m?.pickups).filter(e => e.player === p.id);
  const movementTime = full.timePlayed ?? time, fullPct = (key, fallback) => 100 * u.ratio(full[key] ?? fallback, movementTime);
  const travelled = full.distance ?? distance;
  return {
    boost: { bpm: u.ratio(full.boostUsed ?? used, (full.timePlayed ?? time) / 60), avg: u.ratio(boostSum, boostN),
      collected: full.boostCollected ?? pickups.reduce((s, e) => s + (e.big ? 100 : 12), 0),
      bigPads: full.bigPads ?? pickups.filter(e => e.big).length, smallPads: full.smallPads ?? pickups.filter(e => !e.big).length,
      stolen: full.stolenBigPads ?? 0, pctZero: fullPct('timeZeroBoost', zero), pctFull: fullPct('timeFullBoost', max) },
    movement: { avgSpeed: full.distance != null ? u.ratio(travelled, movementTime) : u.ratio(distance, travelTime),
      pctSupersonic: fullPct('timeSupersonic', ss), pctGround: fullPct('timeGround', ground), pctLowAir: fullPct('timeLowAir', low), pctHighAir: fullPct('timeHighAir', high), distance: travelled },
    positioning: { pctDefThird: pct(def), pctMidThird: pct(mid), pctOffThird: pct(off), pctBehindBall: pct(behind), pctAheadBall: pct(ahead), pctLastBack: pct(last), pctFirstMan: pct(first), avgDistToBall: u.ratio(ballDist, ballN) },
    touches: u.list(m?.touches).filter(e => e.player === p.id).length, timePlayed: movementTime
  };
}
module.exports = { playerStats };
