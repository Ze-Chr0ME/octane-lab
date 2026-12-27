'use strict';
const u = require('./util');
const { playerStats } = require('./stats');
const { rotations } = require('./rotation');
const mechanicKeys = ['aerialHits', 'bicycleHits', 'centers', 'clears', 'firstTouches', 'flipResets', 'dodges'];
const profileKeys = ['camera', 'ballCamPct', 'steering', 'ping', 'carBody', 'title', 'partyLeader'];
const priFields = (p, keys) => Object.fromEntries(keys.map(key => [key, p.pri?.[key] ?? null]));
const impactWeights = Object.entries(u.RATING.impact);

function rate(m, lines) {
  const sampled = u.list(m?.tracks?.t).length > 0;
  const values = lines.map(p => {
    const played = sampled || m?.full?.[p.id]?.timePlayed != null ? p.timePlayed : u.num(m?.duration);
    const minutes = Math.max(u.RATING.minSeconds, played) / 60;
    const impact = impactWeights.reduce((sum, [key, weight]) => sum + weight * p[key], 0);
    return { p, brief: played < u.RATING.minSeconds, score: p.score / minutes, impact: impact / minutes };
  });
  const humans = values.filter(v => !v.p.bot && !v.brief);
  const mean = key => u.ratio(humans.reduce((sum, v) => sum + v[key], 0), humans.length);
  const meanScore = mean('score'), meanImpact = mean('impact');
  for (const v of values) {
    const score = !v.brief && meanScore > 0 ? v.score / meanScore : null;
    const impact = !v.brief && meanImpact > 0 ? v.impact / meanImpact : null;
    // Blend the lobby-relative rates equally, using the available rate for both halves if a mean is zero.
    const rating = (score ?? impact) * u.RATING.scoreWeight + (impact ?? score) * u.RATING.impactWeight;
    v.p.rating = score == null && impact == null ? null : Math.max(0, Math.min(u.RATING.max, rating));
    v.p.ratingParts = { score, impact };
  }
}

function matchContext(m, teams) {
  const context = { forfeit: !!m?.forfeit, leavers: [], shortHanded: [] };
  const times = u.list(m?.tracks?.t), end = times.at(-1), kickoff = u.sorted(m?.kickoffs)[0]?.t;
  if (times.length < 2) return context;
  const leaverCutoff = end - 0.15 * (end - times[0]);
  for (const { team, players } of teams) {
    const present = times.map(() => 0);
    for (const p of players) {
      const positions = m?.tracks?.cars?.[p.id]?.p;
      let last = -1, gap = 0;
      for (let i = 0; i <= times.length; i++) {
        if (i < times.length && !u.point(positions, i)) continue;
        const t = times[i] ?? end;
        // Restore short gaps to the count so respawns do not split or extend a shortage.
        if (gap < i && t < times[gap] + 4) for (let j = gap; j < i; j++) present[j]++;
        if (i === times.length) break;
        present[i]++;
        last = i;
        gap = i + 1;
      }
      if (!p.bot && last >= 0 && times[last] <= leaverCutoff && end >= times[gap] + 4) {
        context.leavers.push({ id: p.id, team, at: times[last] });
      }
    }
    if (kickoff == null || !(m.teamSize > 0)) continue;
    let from = null;
    for (let i = 0; i <= times.length; i++) {
      const t = times[i] ?? end;
      if (i < times.length && present[i] < m.teamSize) {
        from ??= Math.max(t, kickoff);
      } else if (from != null) {
        if (t > from + 10) context.shortHanded.push({ team, from, to: t });
        from = null;
      }
    }
  }
  return context;
}

function scoreboard(m) {
  const players = u.list(m?.players), rankAt = u.sampleRanks(m), rotation = rotations(m, rankAt);
  const lines = players.map(p => {
    const goals = p.goals ?? u.list(m?.goals).filter(g => g.scorer === p.id).length;
    const count = type => u.list(m?.events).filter(e => e.type === type && e.player === p.id).length;
    const assists = p.assists ?? u.list(m?.goals).filter(g => g.assister === p.id).length;
    const saves = p.saves ?? count('save') + count('epicSave'), shots = p.shots ?? count('shot');
    const teammates = players.filter(other => other.team === p.team && other.id !== p.id);
    const leader = p.pri?.partyLeader ?? (teammates.some(other => other.pri?.partyLeader === p.id) ? p.id : null);
    const party = leader == null ? [] : teammates.filter(other => other.id === leader || other.pri?.partyLeader === leader).map(other => other.id);
    return { id: p.id, name: p.name, platform: p.platform, team: p.team, bot: !!p.bot, score: u.num(p.score), goals, assists, saves, shots,
      // shootingPct is a 0..1 ratio as requested; time-based pct fields use 0..100.
      shootingPct: u.ratio(goals, shots), demos: count('demo'), demosTaken: u.list(m?.events).filter(e => e.type === 'demo' && e.victim === p.id).length,
      ...playerStats(m, p, rankAt), mechanics: priFields(p, mechanicKeys), profile: priFields(p, profileKeys), rotation: rotation.get(p.id), party };
  });
  rate(m, lines);
  const teams = [0, 1].map(team => ({ team, won: m?.winner == null ? null : m.winner === team,
    goals: m?.score?.[team] ?? u.list(m?.goals).filter(g => g.team === team).length,
    players: lines.filter(p => p.team === team).sort((a, b) => b.score - a.score || a.id.localeCompare(b.id)) }));
  return { teams, context: matchContext(m, teams) };
}
module.exports = { scoreboard };
