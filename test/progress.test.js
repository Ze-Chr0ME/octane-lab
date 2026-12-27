'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { progress, level, levelCost, matchXp, pickWeek, weekKey, sessions, counts } = require('../src/lib/progress');
const { TROPHIES, TIERS } = require('../src/lib/trophies');
const a = require('../src/lib/rl/analysis');
const model = require('./fixtures/model.json');
const DAY0 = new Date(2026, 5, 1, 18, 0).getTime(); // a Monday, local time
let n = 0;
const match = (o = {}) => ({ id: `M${++n}`, date: new Date(DAY0 + (o.min || 0) * 60e3).toISOString(), matchType: 'Online', duration: 300, won: true, team: 0,
  score: { mine: 3, theirs: 1 }, playlist: { name: 'Ranked Doubles', category: 'doubles', ranked: true }, kickoffs: {},
  me: { id: 'me', score: 400, goals: 1, assists: 0, saves: 0, shots: 2, demos: 0, rating: 1, ...o.me }, feats: { kinds: {}, people: [], ...o.feats }, ...o.set });
const trophy = (p, id) => p.trophies.find(t => t.id === id);

test('catalogue: at least 25 trophies, unique ids, five rising tiers', () => {
  assert.ok(TROPHIES.length >= 25); assert.equal(new Set(TROPHIES.map(t => t.id)).size, TROPHIES.length);
  for (const t of TROPHIES) { assert.equal(t.tiers.length, TIERS.length, t.id); assert.ok(t.tiers.every((v, i) => !i || v > t.tiers[i - 1]), t.id); }
});
test('trophies unlock on the match that reaches the tier and count progress to the next', () => {
  const ms = Array.from({ length: 12 }, (_, i) => match({ min: i * 7 })), g = trophy(progress(ms), 'goals');
  assert.equal(g.value, 12); assert.equal(g.tier, 1); assert.equal(g.next, 50); assert.equal(g.unlocked[0].matchId, ms[9].id);
});
test('one match can unlock several tiers; streaks and best-of trophies do not add up', () => {
  const p = progress([match({ me: { score: 1100 } }), match({ min: 7 }), match({ min: 14, set: { won: false } }), match({ min: 21 })]);
  assert.equal(trophy(p, 'bigScore').tier, 3); assert.equal(trophy(p, 'streak').value, 2); assert.equal(p.streak, 1);
});
test('private and offline matches never count for trophies, XP or challenges', () => {
  const p = progress([match({ set: { matchType: 'Private' } }), match({ set: { matchType: 'Offline' } })]);
  assert.equal(p.level.xp, 0); assert.equal(trophy(p, 'goals').value, 0); assert.equal(counts(match()), true);
  assert.equal(p.sessions.length, 1); assert.equal(p.sessions[0].xp, 0);
});
test('levels: costs rise, and the total splits into level and remainder', () => {
  assert.deepEqual([level(0).level, level(499).level, level(500).level], [1, 1, 2]);
  assert.equal(level(500 + 600 + 10).into, 10); assert.equal(levelCost(100), 3000); assert.equal(matchXp(match()), 100 + 75 + 40);
});
test('challenges: three groups, stable per week, completed only by that week', () => {
  const key = weekKey(DAY0), picks = pickWeek(key);
  assert.equal(key, '2026-06-01'); assert.equal(new Set(picks.map(c => c.group)).size, 3); assert.deepEqual(pickWeek(key), picks);
  const me = { goals: 20, assists: 20, saves: 20, demos: 20, boost: { stolen: 50 } }, feats = { mvp: true, kinds: { aerialGoal: 9, longGoal: 9, epicSave: 9 } };
  const ms = Array.from({ length: 13 }, (_, i) => match({ min: i * 7, me, feats, set: { score: { mine: 3, theirs: 0 }, kickoffs: { wentFirst: 5 } } }));
  const p = progress(ms, DAY0 + 864e5), later = progress(ms, DAY0 + 8 * 864e5);
  assert.equal(p.week.done, 3); assert.equal(p.week.xp, 1500); assert.equal(p.sessions[0].xp, p.level.xp);
  assert.equal(later.week.matches, 0); assert.equal(later.week.done, 0); assert.equal(later.pastWeeks[0].done, 3); assert.equal(later.level.xp, p.level.xp);
});
test('sessions split on a 45 minute break; patterns read the previous result inside a session', () => {
  const ms = [match(), match({ min: 10, set: { won: false } }), match({ min: 20 }), match({ min: 300 })], p = progress(ms);
  assert.deepEqual(sessions(ms).map(s => s.length), [3, 1]); assert.deepEqual(p.patterns.after.map(b => b.played), [1, 1, 0]);
  assert.equal(p.sessions[0].ids[0], ms[3].id);
});
test('people need two shared matches and keep with and against apart', () => {
  const who = (id, team) => ({ id, name: id, team }), feats = (team, extra) => ({ people: [who('me', 0), who('x', team), who(extra, 1)] });
  const p = progress([match({ feats: feats(0, 'a') }), match({ min: 9, feats: feats(1, 'b'), set: { won: false } })]);
  assert.equal(p.people.length, 1); assert.deepEqual(p.people[0].with, { n: 1, wins: 1, losses: 0 }); assert.deepEqual(p.people[0].against, { n: 1, wins: 0, losses: 1 });
});
test('records: lowest wins for the fastest goal, empty input is safe', () => {
  const p = progress([match({ feats: { fastestGoal: 9 } }), match({ min: 7, feats: { fastestGoal: 4 } })]), e = progress([]);
  assert.equal(p.records.find(r => r.id === 'fastGoal').value, 4);
  assert.equal(e.level.level, 1); assert.deepEqual(e.records, []); assert.deepEqual(e.sessions, []); assert.equal(e.week.items.length, 3);
});
test('summaries of a real model carry feats', () => {
  const s = a.summarize(model, model.players[0].id);
  assert.ok(s.feats.people.length >= 2); assert.equal(typeof s.feats.mvp, 'boolean'); assert.ok(s.feats.maxDeficit >= 0);
  assert.equal(progress([s]).trophies.length, TROPHIES.length);
});

test('K/D totals demolitions over a list and survives matches without any', () => {
  const agg = require('node:vm').runInNewContext(`${require('node:fs').readFileSync(require('node:path').join(__dirname, '../src/renderer/data.js'), 'utf8')}\nSTAT.kd.agg`);
  const of = (...l) => agg(l.map(([demos, demosTaken]) => ({ me: { demos, demosTaken } })));
  assert.deepEqual([of([3, 1], [0, 1]), of([2, 0]), of([0, 2]), of([0, 0]), of()], [1.5, 2, 0, null, null]);
});
