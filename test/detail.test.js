'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const api = require('../src/lib/rl/analysis');

const teams = { a: 0, b: 0, c: 0, x: 1 };
const touch = (player, t) => ({ player, t, team: teams[player] });
const goal = (t, scorer = 'a', extra = {}) => ({ t, scorer, team: teams[scorer], frame: t * 30, ...extra });
const at = (track, t, pos) => track.splice(Math.round(t * 10) * 3, 3, ...pos);
const ball = (m, t, pos) => at(m.tracks.ball, t, pos);
const car = (m, id, t, pos) => at(m.tracks.cars[id].p, t, pos);
function model(end = 12) {
  const t = Array.from({ length: end * 10 + 1 }, (_, i) => i / 10);
  const players = Object.entries(teams).map(([id, team]) => ({ id, team }));
  const cars = Object.fromEntries(players.map(({ id }) => [id, { p: t.flatMap(() => [0, 0, 17]), boost: t.map(() => 50) }]));
  return { replayEnd: end, players, tracks: { hz: 10, t, ball: t.flatMap(() => [0, 0, 93]), cars },
    events: [], goals: [], touches: [], pickups: [], kickoffs: [] };
}

test('demo matrix counts directed pairs and ignores incomplete or unrelated events', () => {
  const demo = (player, victim) => ({ type: 'demo', player, victim });
  assert.deepEqual(api.demoMatrix({ events: [demo('a', 'x'), demo('a', 'x'), demo('a', 'b'), demo('x', 'a'),
    demo('a', null), demo(null, 'b'), { type: 'shot', player: 'a', victim: 'c' }] }), { a: { x: 2, b: 1 }, x: { a: 1 } });
  assert.deepEqual(api.demoMatrix({}), {});
});

test('boost economy buckets pads, samples present cars, and tracks uninterrupted starvation', () => {
  const m = model(8), { a, b, c, x } = m.tracks.cars;
  a.boost.fill(10, 10, 40); b.boost.fill(20, 10, 40);
  c.p.fill(null); x.boost.fill(0, 20, 50); car(m, 'x', 4, [null, null, null]);
  a.boost.fill(10, 60); b.boost.fill(30, 60);
  car(m, 'a', 2, [0, -3200, 17]);
  m.pickups = [{ player: 'a', t: 2, big: true, pad: [3072, 4096] }, { player: 'a', t: 2, big: false },
    { player: 'x', t: 3, big: true, pad: [-3072, -4096] }, { player: 'x', t: 4, big: false },
    { player: 'x', t: 5, big: false, y: 20 }];
  const out = api.boostEconomy(m);
  assert.deepEqual(out.series, [[50, 50], [15, 50], [15, 0], [15, 0], [50, null], [50, 50],
    [20, 50], [20, 50], [20, 50]].map((avg, t) => ({ t, avg })));
  assert.deepEqual(out.pads, [{ team: 0, half: 'own', big: 0, small: 1 }, { team: 0, half: 'opp', big: 1, small: 0 },
    { team: 1, half: 'own', big: 0, small: 1 }, { team: 1, half: 'opp', big: 1, small: 0 }]);
  assert.deepEqual(out.stolenBig, [1, 1]);
  assert.deepEqual(out.starved, [{ team: 0, from: 1, to: 4 }]);
  x.boost.fill(0, 50);
  assert.deepEqual(api.boostEconomy(m).starved.at(-1), { team: 1, from: 5, to: 8 });
  delete m.tracks;
  assert.deepEqual(api.boostEconomy(m).series, []);
  assert.deepEqual(api.boostEconomy(m).stolenBig, [1, 1]);
});

test('pressure uses replay time, a present-ball denominator and sorted shot/goal markers', () => {
  const m = model(21);
  m.tracks.ball.fill(null);
  for (const [t, y] of [[0, 100], [5, -100], [9.9, 0], [10, -100], [21, 100]]) ball(m, t, [0, y, 93]);
  m.goals = [goal(14)]; m.events = [{ type: 'shot', t: 8, player: 'x' }, { type: 'save', t: 9, player: 'a' }];
  assert.deepEqual(api.pressure(m), { bins: [
    { t0: 0, t1: 10, share: [1 / 3, 1 / 3] }, { t0: 10, t1: 20, share: [0, 1] }, { t0: 20, t1: 21, share: [1, 0] }
  ], markers: [{ t: 8, kind: 'shot', team: 1 }, { t: 14, kind: 'goal', team: 0 }] });
  delete m.tracks;
  assert.deepEqual(api.pressure(m).bins.map(b => b.share), [[0, 0], [0, 0], [0, 0]]);
  assert.deepEqual(api.pressure({}), { bins: [], markers: [] });
});

test('touches count height bands, speed gain and one dribble per qualifying chain', () => {
  const m = model();
  for (const [t, pos] of [[4, [3900, 0, 160]], [5, [0, 5000, 200]], [6, [4000, 0, 1900]],
    [7, [0, 0, 325]], [8, [4000, 5000, 150]], [10, [null, null, null]]]) car(m, 'a', t, pos);
  ball(m, 7.1, [150, 0, 93]); ball(m, 7.2, [300, 0, 93]); ball(m, 7.3, [450, 0, 93]);
  ball(m, 9.2, [0, 0, 170]); ball(m, 9.3, [0, 0, 250]); ball(m, 9.4, [0, 0, 170]);
  m.touches = [1, 1.5, 2.7, 3.1, 4, 5, 6, 7.03, 8, 9, 9.3, 9.6, 10].map(t => touch('a', t));
  m.touches.push(touch('x', 3.5));
  const before = structuredClone(m), out = api.touchKinds(m);
  assert.deepEqual(out.byPlayer.a, { ground: 8, wall: 2, ceiling: 1, aerial: 1, power: 1, dribble: 1 });
  assert.deepEqual(out.list.filter(t => t.power), [{ t: 7.03, player: 'a', kind: 'aerial', power: true }]);
  assert.ok(out.list.every((t, i) => i === 0 || t.t >= out.list[i - 1].t));
  assert.deepEqual(m, before);
  delete m.tracks;
  assert.deepEqual(api.touchKinds(m).list, []);
  assert.equal(api.touchKinds(m).byPlayer.a.ground, 0);
});

test('scored review captures origin, limits distinct runs, and recognizes solo starts in the own half', () => {
  const m = model();
  m.goals = [goal(10, 'a', { assister: 'b', ballSpeed: 94 }), goal(11, 'x')];
  m.touches = [touch('b', 1), touch('b', 3), touch('c', 4), touch('x', 5), touch('b', 5.5), touch('a', 6), touch('c', 7),
    touch('b', 8), touch('b', 8.5), touch('a', 9)];
  ball(m, 9, [3, 4400, 97]);
  assert.deepEqual(api.scoredReview(m, 'b'), [{ t: 10, scorer: 'a', assister: 'b', ballSpeed: 94, origin: [3, 4400, 97],
    chain: [{ player: 'a', t: 6 }, { player: 'c', t: 7 }, { player: 'b', t: 8.5 }, { player: 'a', t: 9 }], solo: false }]);
  m.touches = [touch('a', 5), touch('a', 9)]; ball(m, 5, [0, -900, 93]);
  assert.equal(api.scoredReview(m, 'a')[0].solo, true);
  m.kickoffs = [{ t: 7 }];
  assert.equal(api.scoredReview(m, 'a')[0].solo, false);
  delete m.tracks;
  assert.equal(api.scoredReview(m, 'a')[0].origin, null);
  assert.deepEqual(api.scoredReview(m, 'unknown'), []);
});

test('missed save requires a recent touch, last-back rank and proximity to goal at the snapshot', () => {
  const m = model(); m.goals = [goal(10, 'x')]; m.touches = [touch('a', 7.5)];
  const tagged = () => api.concededReview(m, 'a')[0].tags.includes('missedSave');
  car(m, 'a', 8, [0, -3000, 17]);
  assert.equal(tagged(), true);
  car(m, 'b', 8, [0, -4000, 17]);
  assert.equal(tagged(), false);
  car(m, 'b', 8, [0, 0, 17]); car(m, 'a', 8, [0, -2400, 17]);
  assert.equal(tagged(), false);
  car(m, 'a', 8, [0, -3000, 17]); m.touches = [touch('a', 7.49)];
  assert.equal(tagged(), false);
});

test('an interception ends the passing chain and resets the solo start', () => {
  const m = model(); m.goals = [goal(10, 'a', { assister: 'b' })];
  m.touches = [touch('b', 7), touch('a', 9), touch('a', 9.5)];
  ball(m, 9, [0, -900, 93]);
  const review = () => api.scoredReview(m, 'a')[0];
  const passing = () => api.highlights(m, 'a', { raw: true }).some(h => h.kind === 'passingGoal');
  assert.equal(passing(), true);
  assert.equal(review().solo, false);
  m.touches.splice(1, 0, touch('x', 8));
  assert.equal(passing(), false);
  assert.deepEqual(review().chain, [{ player: 'a', t: 9.5 }]);
  assert.equal(review().solo, true);
});

test('kickoff spawn uses the first sample on or after kickoff and roles use the later ball distance', () => {
  const m = model(); m.kickoffs = [{ t: 0.02 }]; m.goals = [goal(5)]; m.touches = [touch('x', 2)];
  for (const [id, spawn, y] of [['a', [-2048, -2560, 17], -300], ['b', [256, -3840, 17], -500], ['c', [0, -4608, 17], -1000]]) {
    car(m, id, 0.1, spawn); car(m, id, 1, [0, y, 17]);
  }
  assert.deepEqual(api.kickoffs(m, 'a'), [{ t: 0.02, mine: true, firstTouchTeam: 1, goalWithin5s: 0, spawn: 'diagonal', role: 'went' }]);
  assert.deepEqual(api.kickoffs(m, 'b').map(k => [k.spawn, k.role, k.mine]), [['offCenter', 'cheat', false]]);
  assert.deepEqual(api.kickoffs(m, 'c').map(k => [k.spawn, k.role]), [['back', 'back']]);
  assert.deepEqual(api.kickoffs(m, 'x').map(k => [k.spawn, k.role]), [[null, 'went']]);
  car(m, 'a', 1, [null, null, null]);
  assert.deepEqual(api.kickoffs(m, 'a').map(k => [k.spawn, k.role, k.mine]), [['diagonal', null, false]]);
  delete m.tracks;
  assert.deepEqual(api.kickoffs(m, 'a').map(k => [k.spawn, k.role]), [[null, null]]);
});

const award = (m, type, t, player = 'a') => m.events.push({ type, t, player, frame: t * 30 });
const highlightCases = {
  flipResetGoal: (m, yes) => award(m, 'flipReset', yes ? 7 : 6.9),
  bicycleGoal: (m, yes) => award(m, 'bicycleHit', yes ? 11 : 11.1),
  ceilingShot: (m, yes) => {
    m.touches = [touch('a', 9)]; car(m, 'a', yes ? 6.5 : 6.4, [0, 0, 1900]);
  },
  doubleTap: (m, yes) => {
    m.touches = [touch('a', 8), touch(yes ? 'a' : 'b', 9.5)]; ball(m, 9, [0, 4950, 825]);
  },
  zeroSecondGoal: (m, yes) => { m.regulationEnd = 6; if (!yes) m.overtimeStart = 10; },
  powerShot: (m, yes) => { m.goals[0].ballSpeed = yes ? 130 : 129; },
  demoGoal: (m, yes) => { m.goals = [goal(10, 'b')]; award(m, 'demo', yes ? 7 : 6.9); },
  soloGoal: (m, yes) => {
    m.touches = [touch('a', 5), touch('a', 9)]; ball(m, 5, [0, yes ? -100 : 100, 93]);
  },
  passingGoal: (m, yes) => {
    m.goals = [goal(10, 'b', { assister: 'a' })]; m.touches = [touch('a', yes ? 6 : 5.9), touch('b', 9)];
  },
  ownGoal: (m, yes) => {
    m.goals = [goal(10, 'x')]; m.touches = [touch('a', 8)]; if (!yes) m.touches.push(touch('x', 9));
  }
};
for (const [kind, setup] of Object.entries(highlightCases)) test(`highlight ${kind} requires its trigger`, () => {
  const m = model(), negative = model(); m.goals = [goal(10)]; negative.goals = [goal(10)];
  setup(m, true); setup(negative, false);
  const h = api.highlights(m, 'a', { raw: true }).find(h => h.kind === kind);
  assert.ok(h); assert.equal(h.id, `${kind}-300`); assert.equal(h.t, 10);
  assert.ok(h.label && h.stars >= 1 && h.stars <= 3);
  if (kind === 'ownGoal') { assert.equal(h.blooper, true); assert.equal(h.stars, 1); }
  assert.ok(!api.highlights(negative, 'a', { raw: true }).some(h => h.kind === kind));
});

test('zero-second goals require a known expired clock and include the exact regulation boundary', () => {
  const m = model(); m.goals = [goal(10)];
  const tagged = () => api.highlights(m, 'a', { raw: true }).some(h => h.kind === 'zeroSecondGoal');
  for (const [regulationEnd, expected] of [[null, false], [10.1, false], [10, true]]) {
    m.regulationEnd = regulationEnd;
    assert.equal(tagged(), expected);
  }
});

test('highlights support bicycle goal awards, preserve clip identity and dedupe same-kind clips', () => {
  const m = model(); m.goals = [goal(10)];
  award(m, 'bicycleGoal', 10);
  assert.ok(api.highlights(m, 'a', { raw: true }).some(h => h.kind === 'bicycleGoal'));
  award(m, 'bicycleHit', 9); award(m, 'save', 9);
  const hs = api.highlights(m, 'a', { raw: true });
  assert.equal(hs.filter(h => h.kind === 'bicycleGoal').length, 1);
  assert.equal(hs.find(h => h.id === 'clutchSave-270').label, 'Last-second save');
});
