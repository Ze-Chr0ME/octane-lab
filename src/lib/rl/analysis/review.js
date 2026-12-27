'use strict';
const u = require('./util');
const CHAIN_SECONDS = 8, CHAIN_LIMIT = 4, MISSED_SAVE_SECONDS = 2.5, MISSED_SAVE_DIST = 2500;

function scoredReview(m, me) {
  const p = u.player(m, me);
  if (!p) return [];
  const goals = u.sorted(m?.goals), touches = u.sorted(m?.touches), kickoffs = u.sorted(m?.kickoffs);
  return goals.flatMap((g, n) => {
    if (g.team !== p.team) return [];
    const since = Math.max(goals[n - 1]?.t ?? 0, kickoffs.findLast(k => k.t <= g.t)?.t ?? 0);
    const play = touches.filter(t => t.t >= since && t.t <= g.t);
    const finish = g.scorer == null ? null : play.findLast(t => t.player === g.scorer);
    const origin = finish ? u.ball(m, u.nearest(m, finish.t)) : null;
    // Keep the latest touch in each run so short-window queries can use the same chain.
    const chain = [];
    let first = null;
    for (let i = play.length - 1; i >= 0; i--) {
      const t = play[i], team = t.team ?? u.player(m, t.player)?.team;
      if (t.t < g.t - CHAIN_SECONDS || team === 1 - g.team) break;
      if (t.player == null || team !== g.team) continue;
      if (t.player !== chain.at(-1)?.player) chain.push({ player: t.player, t: t.t });
      first = t;
    }
    const start = first && u.ball(m, u.nearest(m, first.t));
    const solo = !!start && chain.length === 1 && chain[0].player === g.scorer && u.orient(start[1], g.team) < 0;
    chain.length = Math.min(chain.length, CHAIN_LIMIT);
    chain.reverse();
    return [{ t: g.t, scorer: g.scorer ?? null, assister: g.assister ?? null, ballSpeed: g.ballSpeed ?? null, origin, chain, solo }];
  });
}

function concededReview(m, me) {
  const p = u.player(m, me);
  if (!p) return [];
  const mates = u.list(m?.players).filter(q => q.team === p.team && q.id !== me);
  // Without car samples (legacy/empty tracks) presence is unknowable, so every goal is kept.
  const seen = u.list(m?.tracks?.t).map((_, j) => !!u.car(m, me, j)), first = seen.indexOf(true), last = seen.lastIndexOf(true);
  const present = g => first < 0 || m.tracks.t[first] <= g.t && m.tracks.t[last] >= g.t - u.THRESHOLDS.reviewWindow;
  return u.sorted(m?.goals).filter(g => g.team !== p.team && present(g)).map(g => {
    const i = u.nearest(m, g.t - u.THRESHOLDS.snapshotBefore), pos = u.car(m, me, i), bp = u.ball(m, i);
    const boost = m?.tracks?.cars?.[me]?.boost?.[i], lastBack = u.ranks(m, p.team, i)[0]?.id ?? null, tags = [];
    const ahead = (pos, bp) => pos && bp && u.orient(pos[1], p.team) > u.orient(bp[1], p.team);
    if (pos && Number.isFinite(boost) && boost < u.THRESHOLDS.noBoost) tags.push('noBoost');
    if (ahead(pos, bp)) tags.push('aheadOfBall');
    if (pos && u.orient(pos[1], p.team) > u.FIELD.halfLength / 3) tags.push('outOfPosition');
    if (lastBack && lastBack !== me) tags.push('teammateLastBack');
    // Demoed: car present just before the window, then absent inside it (not a late joiner or a leaver).
    const before = u.car(m, me, u.nearest(m, g.t - u.THRESHOLDS.reviewWindow - 1 / (m?.tracks?.hz || 10)));
    let demoed = false, double = false;
    for (let j = 0; j < u.list(m?.tracks?.t).length; j++) {
      const t = m.tracks.t[j];
      if (t < g.t - u.THRESHOLDS.reviewWindow || t >= g.t) continue;
      const my = u.car(m, me, j), ball = u.ball(m, j);
      if (before && m.tracks.cars?.[me] && !my) demoed = true;
      if (my && ball && u.dist(my, ball) <= u.THRESHOLDS.doubleCommit && mates.some(q => {
        const car = u.car(m, q.id, j); return car && u.dist(car, ball) <= u.THRESHOLDS.doubleCommit;
      })) double = true;
    }
    if (demoed) tags.push('demoed');
    if (double) tags.push('doubleCommit');
    const touches = u.list(m?.touches).filter(t => t.player === me && t.t >= g.t - u.THRESHOLDS.overcommitWindow && t.t < g.t);
    if (touches.some(t => u.list(m?.tracks?.t).some((time, j) => time >= t.t && time < g.t && ahead(u.car(m, me, j), u.ball(m, j))))) tags.push('overcommit');
    const myDist = pos ? u.dist(pos, [0, p.team === 0 ? -u.FIELD.halfLength : u.FIELD.halfLength, 0]) : null;
    if (lastBack === me && myDist != null && myDist <= MISSED_SAVE_DIST && touches.some(t => t.t >= g.t - MISSED_SAVE_SECONDS)) tags.push('missedSave');
    const cars = {};
    for (const q of u.list(m?.players)) cars[q.id] = u.car(m, q.id, i);
    return { t: g.t, scorer: g.scorer ?? null, myDist,
      myBoost: pos && Number.isFinite(boost) ? boost : null, lastBack, wasLastBack: lastBack === me, tags,
      snapshot: { t: m?.tracks?.t?.[i] ?? null, ball: bp, cars } };
  });
}
module.exports = { concededReview, scoredReview };
