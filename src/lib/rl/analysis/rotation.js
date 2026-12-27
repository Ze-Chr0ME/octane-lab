'use strict';
const u = require('./util');
const empty = () => ({ pctFirst: null, pctSecond: null, pctThird: null, doubleCommits: null, doubleCommitsPerMin: null });
function rotations(m, rankAt = (team, i) => u.ranks(m, team, i)) {
  const players = u.list(m?.players), times = u.list(m?.tracks?.t), result = new Map();
  const teams = [0, 1].map(team => players.filter(p => p.team === team));
  const teamSize = m?.teamSize || Math.max(...teams.map(team => team.length));
  if (teamSize <= 1) return new Map(players.map(p => [p.id, empty()]));
  const totals = new Map(players.map(p => [p.id, { time: 0, first: 0, second: 0, third: 0, trio: 0, commits: 0, commitEnd: -Infinity }]));
  const close = [];
  for (let i = 0; i < times.length; i++) {
    const dt = u.weight(m, i), ball = u.ball(m, i);
    for (let team = 0; team < teams.length; team++) {
      const rank = rankAt(team, i);
      close.length = 0;
      for (let pos = 0; pos < rank.length; pos++) {
        const p = rank[pos];
        const s = totals.get(p.id);
        s.time += dt;
        if (pos === rank.length - 1) s.first += dt;
        if (pos === 0) s.third += dt;
        if (teamSize >= 3 && rank.length === 3) { s.trio += dt; if (pos === 1) s.second += dt; }
        if (ball && rank.length > 1 && u.dist(u.car(m, p.id, i), ball) <= u.THRESHOLDS.doubleCommit) close.push(s);
      }
      if (close.length < 2) continue;
      for (const s of close) {
        // A run covers the sample's time span. Gaps under one second stay in the same episode.
        if (times[i] >= s.commitEnd + 1) s.commits++;
        s.commitEnd = times[i] + dt;
      }
    }
  }
  for (const [id, s] of totals) {
    const pct = n => 100 * u.ratio(n, s.time);
    result.set(id, s.time ? { pctFirst: pct(s.first), pctSecond: s.trio ? pct(s.second) : null,
      pctThird: pct(s.third), doubleCommits: s.commits, doubleCommitsPerMin: s.commits * 60 / s.time } : empty());
  }
  return result;
}
module.exports = { rotations };
