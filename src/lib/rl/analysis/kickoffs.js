'use strict';
const u = require('./util');
const SPAWN_TOLERANCE = 300;
function spawnAt(pos) {
  if (!pos) return null;
  const [x, y] = pos.map(Math.abs);
  const near = (v, target) => Math.abs(v - target) <= SPAWN_TOLERANCE;
  if (near(x, 2048) && near(y, 2560)) return 'diagonal';
  if (near(x, 256) && near(y, 3840)) return 'offCenter';
  if (x < 100 && near(y, 4608)) return 'back';
  return null;
}
function kickoffs(m, me) {
  const p = u.player(m, me), touches = u.sorted(m?.touches), goals = u.sorted(m?.goals), ks = u.sorted(m?.kickoffs);
  return ks.map((k, n) => {
    const i = u.nearest(m, k.t + u.THRESHOLDS.kickoffSample), bp = u.ball(m, i);
    const cars = p && bp ? u.list(m?.players).filter(q => q.team === p.team && u.car(m, q.id, i)) : [];
    cars.sort((a, b) => u.dist(u.car(m, a.id, i), bp) - u.dist(u.car(m, b.id, i), bp) || a.id.localeCompare(b.id));
    const touch = touches.find(t => t.t > k.t && t.t < (ks[n + 1]?.t ?? Infinity));
    const rank = cars.findIndex(q => q.id === me), at = u.list(m?.tracks?.t).findIndex(t => t >= k.t);
    return { t: k.t, mine: rank === 0, firstTouchTeam: touch?.team ?? null,
      goalWithin5s: goals.find(g => g.t >= k.t && g.t <= k.t + u.THRESHOLDS.kickoffGoal)?.team ?? null,
      spawn: p ? spawnAt(u.car(m, me, at)) : null, role: rank < 0 ? null : ['went', 'cheat'][rank] ?? 'back' };
  });
}
module.exports = { kickoffs };
