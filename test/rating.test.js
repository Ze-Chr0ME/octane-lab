'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { scoreboard } = require('../src/lib/rl/analysis/scoreboard');
const { summarize, aggregate } = require('../src/lib/rl/analysis/overview');
const lines = m => Object.fromEntries(scoreboard(m).teams.flatMap(t => t.players).map(p => [p.id, p]));
const close = (actual, expected) => assert.ok(Math.abs(actual - expected) < 1e-9, `${actual} != ${expected}`);

function tracked(teamSize, teams, t, y) {
  const players = teams.flatMap((ids, team) => ids.map(id => ({ id, team })));
  const cars = Object.fromEntries(players.map(({ id }) => [id, { p: t.flatMap(time => {
    const pos = y(id, time);
    return pos == null ? [null, null, null] : [0, pos, 17];
  }) }]));
  return { players, teamSize, tracks: { t, ball: t.flatMap(() => [0, 0, 17]), cars } };
}

test('rating blends score and impact rates using eligible humans and clamps the result', () => {
  const m = { duration: 60, players: [
    { id: 'a', team: 0, score: 120, goals: 1, assists: 1, saves: 1, shots: 1 },
    { id: 'b', team: 1, score: 180, goals: 1 },
    { id: 'brief', team: 0, score: 1000, goals: 10 },
    { id: 'bot', team: 1, score: 900, goals: 20, bot: true }
  ], full: { a: { timePlayed: 30 }, brief: { timePlayed: 0 } }, events: [{ type: 'demo', player: 'a' }] };
  const { a, b, brief, bot } = lines(m);
  const impact = 2 * (1 + 0.75 + 0.6 + 0.2 + 0.1);
  close(a.ratingParts.score, 240 / 210);
  close(a.ratingParts.impact, impact / ((impact + 1) / 2));
  close(a.rating, (a.ratingParts.score + a.ratingParts.impact) / 2);
  close((a.rating + b.rating) / 2, 1);
  assert.equal(brief.rating, null);
  assert.deepEqual(brief.ratingParts, { score: null, impact: null });
  close(bot.ratingParts.score, 900 / 210);
  assert.equal(bot.rating, 3);
});

test('rating uses the available component when either lobby mean is zero', () => {
  const m = { duration: 60, players: [{ id: 'a', team: 0, score: 150 }, { id: 'b', team: 1, score: 50 }] };
  assert.equal(lines(m).a.rating, 1.5);
  assert.deepEqual(lines(m).a.ratingParts, { score: 1.5, impact: null });
  m.players[0].score = m.players[1].score = 0;
  m.players[0].goals = 1;
  assert.equal(lines(m).a.rating, 2);
  assert.equal(lines(m).b.rating, 0);
  assert.deepEqual(lines(m).a.ratingParts, { score: null, impact: 2 });
  m.players[0].goals = 0;
  assert.equal(lines(m).a.rating, null);
});

test('scoreboard passes optional PRI mechanics and profile fields through', () => {
  const mechanics = { aerialHits: 2, bicycleHits: 0, centers: 3, clears: 4, firstTouches: 5, flipResets: 6, dodges: 7 };
  const profile = { camera: { fov: 110 }, ballCamPct: 0, steering: 1, ping: 0, carBody: 23, title: 'Title', partyLeader: 'a' };
  const m = { players: [{ id: 'a', team: 0, pri: { ...mechanics, ...profile, distractedSec: 1 } },
    { id: 'b', team: 1 }, { id: 'c', team: 1, pri: { clears: 0 } }] };
  const missing = obj => Object.fromEntries(Object.keys(obj).map(key => [key, null]));
  const { a, b, c } = lines(m);
  assert.deepEqual(a.mechanics, mechanics);
  assert.deepEqual(a.profile, profile);
  assert.deepEqual(b.mechanics, missing(mechanics));
  assert.deepEqual(b.profile, missing(profile));
  assert.deepEqual(c.mechanics, { ...missing(mechanics), clears: 0 });
});

test('rotation uses weighted car time and only counts middle position with three present cars', () => {
  const positions = { a: [3000, 0, -3000, 3000, 3000], b: [0, 3000, 0, -3000, -3000], c: [-3000, -3000, 3000, null, null] };
  const times = [0, 1, 3, 4, 5], m = tracked(3, [['a', 'b', 'c'], []], times, (id, t) => positions[id][times.indexOf(t)]);
  const { a } = lines(m);
  assert.deepEqual(a.rotation, { pctFirst: 40, pctSecond: 40, pctThird: 20, doubleCommits: 0, doubleCommitsPerMin: 0 });
  assert.equal(a.rotation.pctFirst, a.positioning.pctFirstMan);
  assert.equal(a.rotation.pctThird, a.positioning.pctLastBack);
  const doubles = tracked(2, [[], ['a', 'b']], [0, 1], id => id === 'a' ? -2000 : 2000);
  assert.equal(lines(doubles).a.rotation.pctFirst, 100);
  assert.equal(lines(doubles).a.rotation.pctSecond, null);
  const duel = tracked(1, [['a'], ['b']], [0, 1], () => 0);
  assert.deepEqual(lines(duel).a.rotation, { pctFirst: null, pctSecond: null, pctThird: null, doubleCommits: null, doubleCommitsPerMin: null });
});

test('double commits count for both teammates and merge gaps under one second', () => {
  const times = [0, 0.1, 0.8, 0.9, 1, 2, 2.1, 3], closeTimes = [0, 0.1, 0.9, 2];
  const m = tracked(3, [['a', 'b', 'c'], ['d']], times,
    (id, t) => id === 'c' ? (t === 0.8 ? 0 : 2000) : closeTimes.includes(t) ? 800 : 2000);
  const { a, b, c, d } = lines(m);
  assert.equal(a.rotation.doubleCommits, 2);
  assert.equal(a.rotation.doubleCommitsPerMin, 40);
  assert.equal(b.rotation.doubleCommits, 2);
  assert.equal(b.rotation.doubleCommitsPerMin, 40);
  assert.equal(c.rotation.doubleCommits, 0);
  assert.equal(d.rotation.doubleCommits, 0);
});

test('context reports sustained shortages after kickoff and excludes demo gaps and bot leavers', () => {
  const m = tracked(2, [['a', 'b'], ['c', 'd']], Array.from({ length: 101 }, (_, i) => i), (id, t) => {
    if (id === 'a' && (t < 17 || t >= 80)) return null;
    if (id === 'b' && ((t >= 17 && t < 20) || t >= 98)) return null;
    if (id === 'c' && t >= 30 && t < 40) return null;
    if (id === 'd' && t >= 84) return null;
    return 0;
  });
  m.players.find(p => p.id === 'd').bot = true;
  m.kickoffs = [{ t: 65 }, { t: 5 }];
  m.forfeit = true;
  assert.deepEqual(scoreboard(m).context, { forfeit: true, leavers: [{ id: 'a', team: 0, at: 79 }],
    shortHanded: [{ team: 0, from: 5, to: 17 }, { team: 0, from: 80, to: 100 }, { team: 1, from: 84, to: 100 }] });
  assert.equal(summarize(m, 'b').shortHanded, true);
  m.kickoffs = [];
  assert.deepEqual(scoreboard(m).context.shortHanded, []);
  assert.deepEqual(scoreboard({}).context, { forfeit: false, leavers: [], shortHanded: [] });
});

test('leavers require an observed car and at least four seconds of trailing absence', () => {
  const m = tracked(3, [['a', 'b', 'c'], ['d']], Array.from({ length: 21 }, (_, i) => 20 + i), (id, t) => {
    if (id === 'c' || (id === 'a' && t >= 37) || (id === 'b' && t >= 36)) return null;
    return 0;
  });
  assert.deepEqual(scoreboard(m).context.leavers, [{ id: 'b', team: 0, at: 35 }]);
});

test('party grouping includes the leader and same-leader teammates and preserves summary context', () => {
  const playlist = { id: 13, name: 'Ranked Standard', ranked: true, category: 'standard' };
  const m = { playlist, forfeit: true, winner: 0, players: [
    { id: 'a', team: 0 }, { id: 'b', team: 0, pri: { partyLeader: 'a' } }, { id: 'c', team: 0, pri: { partyLeader: 'a' } },
    { id: 'd', team: 1, pri: { partyLeader: 'a' } }, { id: 'e', team: 1, pri: { partyLeader: null } }, { id: 'f', team: 1, pri: {} }
  ] };
  const { a, b, c, d, e, f } = lines(m);
  assert.deepEqual([a.party, b.party, c.party, d.party, e.party, f.party], [['b', 'c'], ['a', 'c'], ['a', 'b'], [], [], []]);
  const win = summarize(m, 'a'), loss = summarize(m, 'e'), unknown = summarize({ ...m, playlist: null }, 'f');
  assert.deepEqual([win.forfeit, win.solo, win.partySize, win.shortHanded, win.playlist], [true, false, 3, false, playlist]);
  assert.deepEqual([loss.solo, loss.partySize], [true, 1]);
  assert.deepEqual([unknown.solo, unknown.partySize, unknown.playlist], [null, null, null]);
  assert.deepEqual(aggregate([win, loss, unknown]).byPlaylist,
    { [playlist.name]: { matches: 2, wins: 1 }, Unknown: { matches: 1, wins: 0 } });
});
