'use strict';
// Trophies, XP, weekly challenges, records, play patterns, people and sessions. Everything is a pure function of the
// match summaries, so nothing here is saved: a new replay simply changes the result.
const { TROPHIES, TIERS, shots } = require('./trophies');
const CHALLENGES = require('./challenges');

const XP = Object.freeze({ match: 100, win: 75, mvp: 50, perScore: 0.1, challenge: 400, sweep: 300 });
const SESSION_GAP = 45 * 60e3;
const num = n => (Number.isFinite(n) ? n : 0);
const time = m => Date.parse(m.date) || 0;
// Matches against bots or in a private lobby would make trophies farmable, so they never count.
const counts = m => !!m.me && !/offline|private|local|exhibition/i.test(`${m.matchType || ''} ${m.playlist?.category || ''}`);
const matchXp = m => Math.round(XP.match + (m.won ? XP.win : 0) + (m.feats?.mvp ? XP.mvp : 0) + num(m.me?.score) * XP.perScore);

// Level n needs 500 + 100 (n - 1) XP to finish, capped at 3000.
const levelCost = n => Math.min(3000, 500 + 100 * (n - 1));
function level(xp) {
  let n = 1, rest = Math.max(0, Math.floor(xp));
  while (rest >= levelCost(n)) rest -= levelCost(n++);
  return { level: n, into: rest, need: levelCost(n), xp: Math.max(0, Math.floor(xp)) };
}

// ---------- Weeks and challenges ----------
function weekStart(ms) { // Monday 00:00 local time
  const d = new Date(ms); d.setHours(0, 0, 0, 0); d.setDate(d.getDate() - (d.getDay() + 6) % 7); return d;
}
const weekKey = ms => { const d = weekStart(ms); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`; };
function hash(s) { let h = 2166136261; for (const c of s) h = Math.imul(h ^ c.charCodeAt(0), 16777619); return h >>> 0; }
// Three challenges per week from three different groups, the same for a given week on every machine.
function pickWeek(key) {
  const order = CHALLENGES.map(c => [hash(`${key}|${c.id}`), c]).sort((a, b) => a[0] - b[0] || a[1].id.localeCompare(b[1].id)).map(x => x[1]);
  const out = [];
  for (const c of order) if (out.length < 3 && !out.some(o => o.group === c.group)) out.push(c);
  return out;
}
function weekState(key, list) {
  const items = pickWeek(key).map(c => {
    let doneAt = null, value = 0;
    for (let i = 0; i < list.length; i++) {
      value = c.value(list.slice(0, i + 1));
      if (value >= c.target) { doneAt = list[i].date; break; }
    }
    return { id: c.id, group: c.group, text: c.text, target: c.target, value: Math.min(c.target, value), done: doneAt != null, doneAt, xp: XP.challenge };
  });
  const done = items.filter(i => i.done).length;
  return { key, items, done, xp: done * XP.challenge + (done === items.length ? XP.sweep : 0), sweep: XP.sweep, matches: list.length };
}

// ---------- Trophies ----------
function trophies(list, extra) {
  return TROPHIES.map(t => {
    const unlocked = [], step = t.start ? t.start() : null;
    let value = 0;
    const unlock = (date, matchId) => { while (unlocked.length < TIERS.length && value >= t.tiers[unlocked.length]) unlocked.push({ tier: TIERS[unlocked.length].id, date, matchId }); };
    if (t.extra) for (const date of extra[t.extra] || []) { value++; unlock(date, null); }
    else for (const m of list) { value = step ? step(m) : value + num(t.per(m)); unlock(m.date, m.id); }
    const n = unlocked.length;
    return { id: t.id, name: t.name, desc: t.desc, group: t.group, icon: t.icon, unit: t.unit || '', digits: t.digits || 0, tiers: t.tiers, value, unlocked, tier: n,
      from: n ? t.tiers[n - 1] : 0, next: t.tiers[n] ?? null, xp: TIERS.slice(0, n).reduce((s, x) => s + x.xp, 0) };
  });
}

// ---------- Records ----------
const RECORDS = [
  ['rating', 'Best rating', m => m.me.rating, 2, ''], ['score', 'Highest score', m => m.me.score, 0, 'points'],
  ['goals', 'Most goals', m => m.me.goals || null, 0, 'goals'], ['assists', 'Most assists', m => m.me.assists || null, 0, 'assists'],
  ['saves', 'Most saves', m => m.me.saves || null, 0, 'saves'], ['shots', 'Most shots', m => shots(m) || null, 0, 'shots'],
  ['demos', 'Most demos', m => m.me.demos || null, 0, 'demos'], ['goalSpeed', 'Hardest shot scored', m => m.feats?.topGoalSpeed, 0, 'km/h'],
  ['fastGoal', 'Fastest goal after a kickoff', m => m.feats?.fastestGoal, 1, 's', true],
  ['margin', 'Biggest win', m => (m.won ? num(m.score?.mine) - num(m.score?.theirs) || null : null), 0, 'goals ahead'],
  ['comeback', 'Biggest comeback', m => (m.won ? m.feats?.maxDeficit || null : null), 0, 'goals down'],
  ['touches', 'Most touches', m => m.me.touches || null, 0, 'touches'], ['aerials', 'Most aerial hits', m => m.me.mechanics?.aerialHits || null, 0, 'hits'],
  ['speed', 'Highest average speed', m => (m.me.movement?.avgSpeed ? m.me.movement.avgSpeed * 0.036 : null), 0, 'km/h'],
  ['longest', 'Longest match', m => m.duration || null, 0, 'time'],
];
function streaks(list) {
  let best = { n: 0 }, run = 0, current = 0;
  for (const m of list) {
    if (m.won === true) { if (++run > best.n) best = { n: run, matchId: m.id, date: m.date }; current = Math.max(1, current + 1); }
    else if (m.won === false) { run = 0; current = Math.min(-1, current - 1); }
  }
  return { best, current }; // current > 0: wins in a row, < 0: losses in a row
}
function records(list) {
  const out = [];
  for (const [id, label, f, digits, unit, low] of RECORDS) {
    let best = null;
    for (const m of list) { const v = f(m); if (Number.isFinite(v) && (!best || (low ? v < best.value : v > best.value))) best = { value: v, m }; }
    if (best) out.push({ id, label, digits, unit, value: best.value, matchId: best.m.id, date: best.m.date });
  }
  const { best } = streaks(list);
  if (best.n > 1) out.splice(1, 0, { id: 'streak', label: 'Longest win streak', digits: 0, unit: 'wins', value: best.n, matchId: best.matchId, date: best.date });
  return out;
}

// ---------- Sessions and patterns ----------
function sessions(list) {
  const out = [];
  for (const m of list) {
    const prev = out.at(-1)?.at(-1);
    if (prev && time(m) - time(prev) - num(prev.duration || 300) * 1000 <= SESSION_GAP) out.at(-1).push(m); else out.push([m]);
  }
  return out;
}
const mean = (list, f) => { let s = 0, n = 0; for (const m of list) { const v = f(m); if (Number.isFinite(v)) { s += v; n++; } } return n ? s / n : null; };
const total = (list, f) => list.reduce((s, m) => s + num(f(m)), 0);
const share = (a, b) => (b ? 100 * a / b : null);
// Stats a recap compares with the 30 matches before the session. `low`: less is better.
const RECAP = [
  ['rating', 'Rating', l => mean(l, m => m.me.rating), 2, ''], ['goals', 'Goals per game', l => mean(l, m => m.me.goals), 2, ''],
  ['assists', 'Assists per game', l => mean(l, m => m.me.assists), 2, ''], ['saves', 'Saves per game', l => mean(l, m => m.me.saves), 2, ''],
  ['shooting', 'Shooting', l => share(total(l, m => (shots(m) ? m.me.goals : 0)), total(l, shots)), 0, '%'],
  ['behind', 'Time behind the ball', l => mean(l, m => m.me.positioning?.pctBehindBall), 0, '%'],
  ['zero', 'Time on 0 boost', l => mean(l, m => m.me.boost?.pctZero), 1, '%', true],
  ['speed', 'Average speed', l => mean(l, m => num(m.me.movement?.avgSpeed) * 0.036 || null), 0, ' km/h'],
  ['commits', 'Double commits per minute', l => mean(l, m => m.me.rotation?.doubleCommitsPerMin), 2, '', true],
  ['kickoff', 'Kickoff first touch', l => share(total(l, m => m.kickoffs?.firstTouch), total(l, m => m.kickoffs?.touchKnown)), 0, '%'],
];
function recap(session, before, bonus) {
  const best = session.filter(m => m.me.rating != null).reduce((a, m) => (!a || m.me.rating > a.me.rating ? m : a), null);
  const moment = session.filter(m => m.feats?.best).reduce((a, m) => (!a || m.feats.best.stars > a.feats.best.stars ? m : a), null);
  const deltas = before.length < 5 ? [] : RECAP.map(([id, label, f, digits, unit, low]) => {
    const now = f(session), usual = f(before);
    if (now == null || !usual) return null;
    const change = (now - usual) / Math.abs(usual);
    return { id, label, digits, unit, now, usual, good: low ? change < 0 : change > 0, change };
  }).filter(d => d && Math.abs(d.change) >= 0.03).sort((a, b) => Math.abs(b.change) - Math.abs(a.change));
  const last = session.at(-1);
  return { id: session[0].id, start: session[0].date, end: new Date(time(last) + num(last.duration || 300) * 1000).toISOString(),
    ids: session.map(m => m.id), wins: session.filter(m => m.won === true).length, losses: session.filter(m => m.won === false).length,
    rating: mean(session, m => m.me.rating), goals: total(session, m => m.me.goals), assists: total(session, m => m.me.assists), saves: total(session, m => m.me.saves),
    best: best && { matchId: best.id, rating: best.me.rating }, moment: moment && { matchId: moment.id, ...moment.feats.best },
    xp: total(session, m => (counts(m) ? matchXp(m) : 0)) + bonus, deltas };
}
const bucket = (label, list) => ({ label, played: list.length, wins: list.filter(m => m.won === true).length, rating: mean(list, m => m.me.rating) });
function patterns(list, groups) {
  const prevIs = (n, won) => groups.flatMap(s => s.filter((_, i) => i >= n && s.slice(i - n, i).every(p => p.won === won)));
  return {
    hours: Array.from({ length: 24 }, (_, i) => bucket(`${String(i).padStart(2, '0')}:00`, list.filter(m => new Date(m.date).getHours() === i))),
    weekdays: ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'].map((d, i) => bucket(d, list.filter(m => (new Date(m.date).getDay() + 6) % 7 === i))),
    nth: Array.from({ length: 8 }, (_, i) => bucket(i === 7 ? '8+' : String(i + 1), groups.flatMap(s => (i === 7 ? s.slice(7) : s.slice(i, i + 1))))),
    after: [bucket('After a win', prevIs(1, true)), bucket('After a loss', prevIs(1, false)), bucket('After 2 losses in a row', prevIs(2, false))],
  };
}

// ---------- People ----------
function people(list) {
  const by = new Map();
  for (const m of list) for (const p of m.feats?.people || []) {
    if (p.id === m.me.id) continue;
    const row = by.get(p.id) || { id: p.id, name: p.name, platform: p.platform, with: { n: 0, wins: 0, losses: 0 }, against: { n: 0, wins: 0, losses: 0 }, last: null };
    const side = p.team === m.team ? row.with : row.against;
    side.n++; if (m.won === true) side.wins++; else if (m.won === false) side.losses++;
    row.name = p.name; row.last = m.date; by.set(p.id, row); // matches run oldest first, so the latest name wins
  }
  return [...by.values()].filter(p => p.with.n + p.against.n >= 2).sort((a, b) => b.with.n + b.against.n - a.with.n - a.against.n || a.id.localeCompare(b.id));
}

function progress(summaries, now = Date.now()) {
  const all = (summaries || []).filter(m => m?.me && time(m)).sort((a, b) => time(a) - time(b)), list = all.filter(counts);
  const byWeek = new Map();
  for (const m of list) { const k = weekKey(time(m)); if (!byWeek.has(k)) byWeek.set(k, []); byWeek.get(k).push(m); }
  const thisWeek = weekKey(now), nextWeek = weekStart(now); nextWeek.setDate(nextWeek.getDate() + 7);
  if (!byWeek.has(thisWeek)) byWeek.set(thisWeek, []);
  const weeks = [...byWeek].sort((a, b) => b[0].localeCompare(a[0])).map(([k, ms]) => weekState(k, ms));
  const challengeDates = weeks.flatMap(w => w.items.filter(i => i.done).map(i => i.doneAt)).sort();
  const board = trophies(list, { challenges: challengeDates });
  const earned = { matches: total(list, matchXp), challenges: total(weeks, w => w.xp), trophies: total(board, t => t.xp) };
  // XP that came from trophies and challenges, by the time of the match that completed them.
  const tierXp = Object.fromEntries(TIERS.map(t => [t.id, t.xp]));
  const bonuses = [...board.flatMap(t => t.unlocked.map(u => [Date.parse(u.date), tierXp[u.tier]])), ...challengeDates.map(d => [Date.parse(d), XP.challenge]),
    ...weeks.filter(w => w.done === w.items.length).map(w => [Math.max(...w.items.map(i => Date.parse(i.doneAt))), XP.sweep])];
  const groups = sessions(all);
  let index = 0;
  const recaps = groups.map(s => {
    const from = time(s[0]), to = time(s.at(-1)), before = all.slice(Math.max(0, index - 30), index); index += s.length;
    return recap(s, before, bonuses.reduce((sum, [t, x]) => sum + (t >= from && t <= to ? x : 0), 0));
  }).reverse();
  return { tiers: TIERS, level: level(earned.matches + earned.challenges + earned.trophies), earned, rules: XP, trophies: board,
    week: { ...weeks.find(w => w.key === thisWeek), endsAt: nextWeek.toISOString() }, pastWeeks: weeks.filter(w => w.key !== thisWeek).slice(0, 12),
    streak: streaks(all).current, records: records(list), patterns: patterns(all, groups), people: people(all), sessions: recaps };
}
module.exports = { progress, level, levelCost, matchXp, pickWeek, weekKey, sessions, counts, XP };
