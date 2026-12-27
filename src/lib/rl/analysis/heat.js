'use strict';
const u = require('./util');
function heatPoints(m, { player = null, kind = 'position' } = {}) {
  const out = [], add = (pos, t, id) => { if (pos && (player == null || player === id)) out.push({ x: pos[0], y: pos[1], z: pos[2], t, player: id }); };
  if (kind === 'position') {
    for (let i = 0; i < u.list(m?.tracks?.t).length; i++) for (const p of u.list(m?.players)) add(u.car(m, p.id, i), m.tracks.t[i], p.id);
  } else {
    const events = kind === 'touches' ? u.list(m?.touches) : kind === 'goals' ? u.list(m?.goals) : u.list(m?.events).filter(e => e.type === ({ shots: 'shot', demos: 'demo' })[kind]);
    for (const e of u.sorted(events)) {
      const id = kind === 'goals' ? e.scorer : e.player, i = u.nearest(m, e.t);
      add(kind === 'demos' ? u.car(m, id, i) : u.ball(m, i), e.t, id ?? null);
    }
  }
  return out;
}
module.exports = { heatPoints };
