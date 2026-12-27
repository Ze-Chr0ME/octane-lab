'use strict';
const u = require('./util');
const { scoreboard } = require('./scoreboard');
const { highlights } = require('./highlights');
const { kickoffs } = require('./kickoffs');
// Kickoff counts for the Overview: the role taken, which team touched the ball first and goals within 5 s of the kickoff.
function kickoffSummary(m, me) {
  const out = { n: 0, went: 0, cheat: 0, back: 0, firstTouch: 0, touchKnown: 0, wentFirst: 0, wentKnown: 0, goalsFor: 0, goalsAgainst: 0 };
  if (!me) return out;
  for (const k of kickoffs(m, me.id)) {
    out.n++;
    if (k.role) out[k.role]++;
    if (k.firstTouchTeam != null) {
      out.touchKnown++; if (k.firstTouchTeam === me.team) out.firstTouch++;
      if (k.role === 'went') { out.wentKnown++; if (k.firstTouchTeam === me.team) out.wentFirst++; }
    }
    if (k.goalWithin5s === me.team) out.goalsFor++; else if (k.goalWithin5s != null) out.goalsAgainst++;
  }
  return out;
}
// What trophies, challenges and records need from a match beyond the scoreboard line. Kinds are counted before merging,
// so an aerial goal that is also a long-range goal counts for both.
function feats(m, me, teams, merged) {
  if (!me) return null;
  const kinds = {}, mine = u.list(m?.goals).filter(g => g.scorer === me.id), kicks = u.list(m?.kickoffs), score = [0, 0];
  for (const h of highlights(m, me.id, { raw: true })) kinds[h.kind] = (kinds[h.kind] || 0) + 1;
  let maxDeficit = 0;
  for (const g of u.sorted(m?.goals)) { score[g.team]++; maxDeficit = Math.max(maxDeficit, score[1 - me.team] - score[me.team]); }
  const after = mine.map(g => g.t - (kicks.findLast(k => k.t <= g.t)?.t ?? NaN)).filter(Number.isFinite), speeds = mine.map(g => g.ballSpeed).filter(Number.isFinite);
  const own = teams.find(t => t.team === me.team)?.players || [];
  const best = merged.filter(h => !h.blooper).reduce((a, h) => (!a || h.stars > a.stars ? h : a), null);
  return { kinds, maxDeficit, topGoalSpeed: speeds.length ? Math.max(...speeds) : null, fastestGoal: after.length ? Math.min(...after) : null,
    mvp: me.team === m?.winner && own.every(p => p.id === me.id || u.num(p.score) < u.num(me.score)),
    best: best && { id: best.id, label: best.label, stars: best.stars, t: best.t },
    people: teams.flatMap(t => t.players).filter(p => !p.bot).map(p => ({ id: p.id, name: p.name, platform: p.platform, team: p.team })) };
}
function summarize(m, id) {
  const { teams, context } = scoreboard(m);
  const me = teams.flatMap(t => t.players).find(p => p.id === id) ?? null, hs = highlights(m, id);
  const partyKnown = me && (me.party.length > 0 || u.player(m, id)?.pri?.partyLeader !== undefined);
  return { id: m?.id, date: m?.date, map: m?.map, matchType: m?.matchType, playlist: m?.playlist ?? null, teamSize: m?.teamSize,
    duration: u.num(m?.duration), overtime: !!m?.overtime, team: me?.team ?? null, won: me && m?.winner != null ? me.team === m.winner : null,
    forfeit: context.forfeit, solo: partyKnown ? me.party.length === 0 : null, partySize: partyKnown ? 1 + me.party.length : null,
    shortHanded: context.shortHanded.some(s => s.team === me?.team),
    score: { mine: me ? u.num(m?.score?.[me.team]) : 0, theirs: me ? u.num(m?.score?.[1 - me.team]) : 0 }, me, kickoffs: kickoffSummary(m, me), highlightCount: hs.length, bestStars: Math.max(0, ...hs.map(h => h.stars)), feats: feats(m, me, teams, hs) };
}
function aggregate(summaries = []) {
  const ss = u.list(summaries), wins = ss.filter(s => s.won === true).length, losses = ss.filter(s => s.won === false).length;
  const totals = Object.fromEntries(['goals', 'assists', 'saves', 'shots', 'demos'].map(key => [key, ss.reduce((sum, s) => sum + u.num(s.me?.[key]), 0)]));
  const group = key => {
    const out = {};
    for (const s of ss) {
      const name = String(key(s) ?? 'Unknown');
      if (!Object.hasOwn(out, name)) Object.defineProperty(out, name, { value: { matches: 0, wins: 0 }, enumerable: true });
      out[name].matches++; if (s.won === true) out[name].wins++;
    }
    return out;
  };
  return { matches: ss.length, wins, losses, winRate: 100 * u.ratio(wins, ss.length), ...totals,
    perGame: Object.fromEntries(Object.entries(totals).map(([key, n]) => [key, u.ratio(n, ss.length)])),
    byMap: group(s => s.map), byTeamSize: group(s => s.teamSize), byPlaylist: group(s => s.playlist?.name),
    recent: ss.slice().sort((a, b) => String(b.date ?? '').localeCompare(String(a.date ?? ''))).slice(0, 20) };
}
module.exports = { summarize, aggregate };
