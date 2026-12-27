'use strict';
const u = require('./util');
// The ball's flight before every goal, turned so `me` always attacks towards +x: [along the pitch, to the left of the attack, height].
// It starts at the scorer's last touch, at most five seconds before the goal.
function goalPaths(m, me) {
  const team = u.list(m?.players).find(p => p.id === me)?.team; if (team == null || !m.tracks?.t?.length) return [];
  const sign = team === 0 ? 1 : -1, touches = u.sorted(u.list(m.touches));
  return u.sorted(u.list(m.goals)).map(g => {
    const touch = touches.findLast(t => t.player === g.scorer && t.t <= g.t && t.t >= g.t - 5), from = u.nearest(m, touch?.t ?? g.t - 1.5), to = u.nearest(m, g.t), path = [];
    for (let i = from; i <= to; i++) { const b = u.ball(m, i); if (b) path.push([Math.round(b[1] * sign), Math.round(b[0] * sign), Math.round(b[2])]); }
    return { matchId: m.id, t: g.t, scorer: u.list(m.players).find(p => p.id === g.scorer)?.name || null, ours: g.team === team, mine: g.team === team && g.scorer === me, path };
  }).filter(g => g.path.length > 1);
}
module.exports = { goalPaths };
