'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const api = require('../src/lib/rl/analysis');
const { playerStats } = require('../src/lib/rl/analysis/stats');
const u = require('../src/lib/rl/analysis/util');
const model = require('./fixtures/model.json');
const [a, b, c, d] = model.players.map(p => p.id);
const clone = () => structuredClone(model);
const close = (actual, expected, epsilon = 1e-7) => assert.ok(Math.abs(actual - expected) < epsilon, `${actual} != ${expected}`);
const line = (m, id) => api.scoreboard(m).teams.flatMap(t => t.players).find(p => p.id === id);

test('fixture has compact-model tracks, both teams, null cars, pickups and full metrics', () => {
  assert.equal(model.v, 5);
  assert.equal(model.tracks.t.length, 801);
  assert.equal(model.tracks.ball.length, 2403);
  for (const p of model.players) {
    const tr = model.tracks.cars[p.id];
    assert.equal(tr.p.length, 2403);
    for (const key of ['yaw', 'boost', 'ss']) assert.equal(tr[key].length, 801);
  }
  close(model.full[a].timePlayed, 79.5);
  assert.ok(model.tracks.cars[a].p.includes(null));
  assert.ok(model.pickups.some(p => p.big) && model.pickups.some(p => !p.big));
});

test('scoreboard uses header totals, event demos and full boost/movement metrics', () => {
  const board = api.scoreboard(model), alpha = line(model, a);
  assert.deepEqual(board.teams.map(t => [t.team, t.goals, t.won]), [[0, 2, true], [1, 1, false]]);
  assert.deepEqual([alpha.goals, alpha.assists, alpha.saves, alpha.shots, alpha.demos, alpha.demosTaken], [1, 1, 2, 3, 2, 0]);
  close(alpha.shootingPct, 1 / 3);
  assert.equal(line(model, c).demosTaken, 1);
  assert.equal(line(model, d).demosTaken, 1);
  assert.equal(line(model, d).bot, true);
  assert.equal(line(model, d).shootingPct, 0);
  close(alpha.boost.bpm, 240 / (79.5 / 60));
  close(alpha.movement.avgSpeed, 1100);
  assert.equal(alpha.boost.collected, 300);
  assert.equal(alpha.boost.stolen, 1);
  assert.equal(alpha.touches, 6);
  const humans = board.teams.flatMap(t => t.players).filter(p => !p.bot);
  close(alpha.rating, Math.min(3, (alpha.ratingParts.score + alpha.ratingParts.impact) / 2));
  close(humans.reduce((s, p) => s + p.rating, 0) / humans.length, 1);
  for (const p of board.teams.flatMap(t => t.players)) {
    close(p.positioning.pctDefThird + p.positioning.pctMidThird + p.positioning.pctOffThird, 100);
    close(p.positioning.pctBehindBall + p.positioning.pctAheadBall, 100);
    close(p.movement.pctGround + p.movement.pctLowAir + p.movement.pctHighAir, 100);
    assert.ok(p.rating >= 0 && p.rating <= 3);
  }
  assert.deepEqual(playerStats(model, model.players[0]).boost, alpha.boost);
});

test('sampled fallback respects car existence, team orientation and category boundaries', () => {
  const m = clone(); delete m.full;
  const alpha = line(m, a);
  assert.equal(alpha.boost.bigPads, 2);
  assert.equal(alpha.boost.smallPads, 1);
  assert.equal(alpha.boost.collected, 212);
  assert.ok(alpha.boost.bpm > 0);
  const tiny = { duration: 1, replayEnd: 1, players: [{ id: a, team: 0 }, { id: b, team: 0 }, { id: c, team: 1 }], tracks: { hz: 1, t: [0], ball: [0, 0, 93], cars: {
    [a]: { p: [0, -3000, 17], boost: [0], ss: [0] }, [b]: { p: [0, 2000, 400], boost: [100] }, [c]: { p: [0, 3000, 700], boost: [50] }
  } } };
  const pa = line(tiny, a), pb = line(tiny, b), pc = line(tiny, c);
  assert.equal(pa.positioning.pctDefThird, 100);
  assert.equal(pc.positioning.pctDefThird, 100);
  assert.equal(pb.positioning.pctOffThird, 100);
  assert.equal(pa.positioning.pctLastBack, 100);
  assert.equal(pb.positioning.pctFirstMan, 100);
  assert.equal(pa.positioning.pctBehindBall, 100);
  assert.equal(pb.positioning.pctAheadBall, 100);
  assert.equal(pa.boost.pctZero, 100);
  assert.equal(pb.boost.pctFull, 100);
  assert.equal(pb.movement.pctLowAir, 100);
  assert.equal(pc.movement.pctHighAir, 100);
});

test('timeline is sorted and attaches cumulative goals, teams and demo victims', () => {
  const rows = api.timeline(model);
  assert.deepEqual(rows.filter(e => e.kind === 'goal').map(e => e.score), [[1, 0], [1, 1], [2, 1]]);
  assert.equal(rows.filter(e => e.kind === 'kickoff').length, 4);
  assert.equal(rows.find(e => e.kind === 'demo').victim, c);
  assert.equal(rows.find(e => e.kind === 'demo').team, 0);
  assert.ok(rows.every((r, i) => i === 0 || r.t >= rows[i - 1].t));
});

test('highlights identify aerial, long-range, assists, saves, demos and clutches', () => {
  const hs = api.highlights(model, a), kinds = hs.map(h => h.kind);
  for (const kind of ['aerialGoal', 'assist', 'demo', 'multiDemo']) assert.ok(kinds.includes(kind), kind);
  // One moment shows one highlight: the aerial goal absorbs the plain goal of the same second.
  const aerial = hs.find(h => h.kind === 'aerialGoal');
  assert.ok(aerial.also.includes('Goal'));
  assert.equal(hs.some(h => h.kind === 'goal' && Math.abs(h.t - aerial.t) <= 1), false);
  for (const fam of [['goal', 'aerialGoal', 'longGoal', 'overtimeGoal', 'flipResetGoal', 'bicycleGoal', 'ceilingShot', 'doubleTap', 'zeroSecondGoal', 'powerShot', 'soloGoal', 'passingGoal', 'demoGoal'], ['save', 'epicSave', 'clutchSave']]) {
    const xs = hs.filter(h => fam.includes(h.kind)).sort((x, y) => x.t - y.t);
    for (let i = 1; i < xs.length; i++) assert.ok(xs[i].t - xs[i - 1].t > 1, `${xs[i - 1].kind} and ${xs[i].kind} share a moment`);
  }
  assert.equal(hs.find(h => h.kind === 'aerialGoal').stars, 2);
  assert.equal(hs.find(h => h.kind === 'multiDemo').stars, 2);
  assert.deepEqual(hs.find(h => h.kind === 'clutchSave').also, ['Epic save']); // the epic save of the same second is folded in
  assert.equal(hs.find(h => h.kind === 'clutchSave').stars, 3);
  assert.equal(api.highlights(model, c, { raw: true }).find(h => h.kind === 'longGoal').stars, 2);
  assert.equal(api.highlights(model, b, { raw: true }).find(h => h.kind === 'goal').stars, 1);
  assert.equal(new Set(hs.map(h => h.id)).size, hs.length);
  for (const h of hs) {
    assert.ok(h.id.startsWith(`${h.kind}-`));
    assert.equal(h.start, Math.max(0, h.t - 7));
    assert.equal(h.end, Math.min(model.replayEnd, h.t + 3));
  }
});

test('late highlights clamp to the replay end, not the game-clock duration', () => {
  const m = clone(); m.duration = 300; m.replayEnd = 420; delete m.regulationEnd; m.goals = []; m.events = [{ type: 'demo', t: 400, frame: 24000, player: a, victim: c }];
  const [h] = api.highlights(m, a);
  assert.deepEqual([h.start, h.end], [393, 403]);
  m.events = [{ type: 'save', t: 415, frame: 24900, player: a }];
  assert.ok(api.highlights(m, a).some(h => h.kind === 'clutchSave' && h.end === 418));
  m.regulationEnd = 300; // replay tail after regulation (goal replays, post-game) is not clutch time
  assert.equal(api.highlights(m, a).some(h => h.kind === 'clutchSave'), false);
  m.events = [{ type: 'save', t: 295, frame: 17700, player: a }];
  assert.ok(api.highlights(m, a).some(h => h.kind === 'clutchSave'));
  delete m.replayEnd; m.tracks.t.push(430);
  assert.equal(u.replayEnd(m), 430);
  m.tracks.t = [390, 430]; m.events = [{type:'demo',t:392,frame:1,player:a,victim:c}];
  const [early] = api.highlights(m, a);
  assert.deepEqual([early.start,early.end], [390,395]);
  assert.equal(u.replayEnd({duration:300}), 0, 'game-clock duration never supplies a replay bound');
  assert.equal(u.replayEnd({replayEnd:0,tracks:{t:[100]}}), 0);
});

test('overtime winner, combined goal stars, clutch scores and clip boundaries', () => {
  const m = clone(); m.overtime = true;
  m.events.push({ type: 'aerialGoal', t: 44, frame: 2640, player: b }, { type: 'longGoal', t: 44, frame: 2640, player: b });
  assert.equal(api.highlights(m, b).find(h => h.kind === 'overtimeGoal').stars, 3);
  assert.equal(api.highlights(m, a).some(h => h.kind === 'overtimeGoal'), false);
  assert.equal(api.highlights(m, a).some(h => h.kind === 'clutchSave' && h.t === 30), false, 'legacy overtime flag alone is not in-OT at every time');
  const behind = clone(); behind.goals = [{ t: 1, frame: 60, team: 1, scorer: c }]; behind.events = [{ type: 'save', t: 78, frame: 4680, player: a }];
  assert.equal(api.highlights(behind, a).some(h => h.kind === 'clutchSave'), false);
  behind.events = [{ type: 'save', t: 1, frame: 60, player: a }, { type: 'demo', t: 79, frame: 4740, player: a }];
  const hs = api.highlights(behind, a);
  assert.equal(hs[0].start, 0); assert.equal(hs.at(-1).end, 80);
});

test('conceded review captures all seven constructed tags at goal minus two seconds', () => {
  const [r] = api.concededReview(model, a);
  assert.equal(r.t, 40); assert.equal(r.scorer, c);
  assert.equal(r.snapshot.t, 38);
  assert.deepEqual(r.snapshot.ball, [0, 2000, 93]);
  assert.deepEqual(r.snapshot.cars[a], [0, 2500, 17]);
  assert.equal(r.myBoost, 5); assert.equal(r.lastBack, b); assert.equal(r.wasLastBack, false);
  close(r.myDist, Math.hypot(7620, 17));
  assert.deepEqual(r.tags.slice().sort(), ['noBoost', 'doubleCommit', 'aheadOfBall', 'demoed', 'outOfPosition', 'overcommit', 'teammateLastBack'].sort());
  assert.equal(api.concededReview(model, c).length, 2);
  const m = clone(); m.tracks.cars[a].p.fill(null, 380 * 3);
  const absent = api.concededReview(m, a)[0];
  assert.equal(absent.myBoost, null); assert.equal(absent.myDist, null);
  assert.equal(absent.snapshot.cars[a], null);
  assert.ok(absent.tags.includes('demoed'));
  assert.equal(absent.tags.includes('aheadOfBall'), false);
});

test('kickoffs use t+1 nearest teammate, first subsequent touch and five-second goal', () => {
  // spawn/role are covered in detail.test.js; this fixture checks the original fields.
  assert.deepEqual(api.kickoffs(model, a).map(({ spawn, role, ...k }) => k), [
    { t: 0, mine: true, firstTouchTeam: 0, goalWithin5s: null },
    { t: 21, mine: true, firstTouchTeam: 1, goalWithin5s: null },
    { t: 41, mine: true, firstTouchTeam: 0, goalWithin5s: 0 },
    { t: 45, mine: true, firstTouchTeam: 1, goalWithin5s: null }
  ]);
  assert.ok(api.kickoffs(model, b).every(k => !k.mine));
});

test('heat points cover all five kinds and omit null cars', () => {
  assert.equal(api.heatPoints(model, { player: a, kind: 'position' }).length, 796);
  assert.equal(api.heatPoints(model).length, 801 * 4 - 5);
  assert.equal(api.heatPoints(model, { kind: 'goals' }).length, 3);
  assert.equal(api.heatPoints(model, { player: a, kind: 'goals' }).length, 1);
  assert.equal(api.heatPoints(model, { player: a, kind: 'shots' }).length, 3);
  assert.equal(api.heatPoints(model, { kind: 'demos' }).length, 2);
  assert.equal(api.heatPoints(model, { player: a, kind: 'touches' }).length, 6);
  assert.deepEqual(api.heatPoints(model, { kind: 'goals' })[0], { x: model.tracks.ball[600], y: model.tracks.ball[601], z: model.tracks.ball[602], t: 20, player: a });
  assert.deepEqual(api.heatPoints(model, { kind: 'unsupported' }), []);
});

test('summary and aggregate preserve perspective, totals, groups and newest twenty', () => {
  const s = api.summarize(model, a), loss = api.summarize(model, c);
  assert.equal(s.won, true); assert.equal(s.team, 0);
  assert.deepEqual(s.score, { mine: 2, theirs: 1 });
  assert.equal(s.bestStars, 3); assert.equal(s.highlightCount, api.highlights(model, a).length);
  const ks = api.kickoffs(model, a);
  assert.equal(s.kickoffs.n, ks.length);
  assert.equal(s.kickoffs.went + s.kickoffs.cheat + s.kickoffs.back, ks.filter(k => k.role).length);
  assert.equal(s.kickoffs.firstTouch, ks.filter(k => k.firstTouchTeam === 0).length);
  assert.equal(s.kickoffs.goalsFor, ks.filter(k => k.goalWithin5s === 0).length);
  assert.equal(api.summarize(model, 'absent').kickoffs.n, 0);
  const out = api.aggregate([s, loss]);
  assert.deepEqual([out.matches, out.wins, out.losses, out.winRate], [2, 1, 1, 50]);
  assert.deepEqual([out.goals, out.assists, out.saves, out.shots, out.demos], [2, 1, 3, 5, 2]);
  assert.equal(out.perGame.shots, 2.5);
  assert.deepEqual(out.byMap[model.map], { matches: 2, wins: 1 });
  assert.deepEqual(out.byTeamSize['2'], { matches: 2, wins: 1 });
  const many = Array.from({ length: 25 }, (_, i) => ({ ...s, date: `2026-11-${String(i + 1).padStart(2, '0')}` }));
  const snapshot = JSON.stringify(many);
  assert.equal(api.aggregate(many).recent.length, 20);
  assert.equal(api.aggregate(many).recent[0].date, '2026-11-25');
  assert.equal(JSON.stringify(many), snapshot);
  assert.equal(api.aggregate().winRate, 0);
});

test('missing optional data, absent identity, empty model and pure repeated calls', () => {
  const m = clone(); delete m.full; m.events = []; m.pickups = []; m.touches = [];
  assert.equal(line(m, a).demos, 0); assert.equal(line(m, a).boost.collected, 0);
  assert.equal(api.highlights(m, a).some(h => h.kind === 'aerialGoal'), false);
  assert.equal(api.summarize(m, null).me, null);
  assert.equal(api.summarize(m, 'absent').won, null);
  assert.deepEqual(api.highlights(m, null), []);
  assert.deepEqual(api.concededReview(m, 'absent'), []);
  assert.ok(api.kickoffs(m, null).every(k => !k.mine && k.firstTouchTeam === null));
  for (const fn of ['timeline', 'highlights', 'concededReview', 'kickoffs', 'heatPoints']) assert.deepEqual(api[fn]({}), []);
  assert.equal(api.scoreboard({}).teams.length, 2);
  const empty = clone(); delete empty.tracks; delete empty.full;
  assert.equal(line(empty, a).boost.avg, 0);
  assert.equal(api.concededReview(empty, a)[0].snapshot.ball, null);
  const before = JSON.stringify(model);
  for (let i = 0; i < 2; i++) { api.summarize(model, a); api.timeline(model); api.concededReview(model, a); api.heatPoints(model); api.kickoffs(model, a); }
  assert.equal(JSON.stringify(model), before);
});

test('rating ignores humans who barely played; multiDemo is one per spree', () => {
  const m = clone(), base = line(m, a).rating;
  m.full[b].timePlayed = 5;
  assert.equal(line(m, b).rating, null);
  assert.notEqual(line(m, a).rating, base);
  const rated = api.scoreboard(m).teams.flatMap(t => t.players).filter(p => !p.bot && p.rating != null);
  close(rated.reduce((s, p) => s + p.rating, 0) / rated.length, 1);
  const x = clone(); x.goals = []; x.events = [4, 8, 12, 40].map((t, i) => ({ type: 'demo', t, frame: 100 + i, player: a, victim: c }));
  const hs = api.highlights(x, a).filter(h => h.kind === 'multiDemo');
  assert.equal(hs.length, 1); assert.equal(hs[0].stars, 3); assert.equal(hs[0].t, 12);
});

test('exported tuning constants and private sampling helpers have explicit boundaries', () => {
  assert.equal(api.FIELD.halfLength, 5120); assert.equal(api.FIELD.supersonic, 2200);
  assert.equal(api.THRESHOLDS.noBoost, 15); assert.equal(api.THRESHOLDS.doubleCommit, 800);
  assert.equal(api.RATING.minSeconds, 30); assert.equal(api.RATING.max, 3);
  assert.deepEqual(u.list(null), []); assert.equal(u.num(NaN), 0); assert.equal(u.ratio(1, 0), 0);
  assert.equal(u.orient(100, 1), -100); assert.equal(u.dist([0, 0, 0], [3, 4, 0]), 5);
  assert.equal(u.point([null, null, null], 0), null); assert.equal(u.nearest({}, 1), -1);
  assert.equal(u.car({}, a, -1), null); assert.equal(u.ball({}, -1), null);
  assert.equal(u.player(model, a).id, a); assert.equal(u.weight(model, 800), 0);
  assert.equal(u.nearest(model, 38.04), 380);
});


test('OT boundary excludes regulation saves and goals and includes events at the boundary', () => {
  const m = clone(); m.overtime = true; m.overtimeStart = 42;
  assert.equal(api.highlights(m, a).some(h => h.kind === 'clutchSave' && h.t === 30), false);
  assert.equal(api.highlights(m, a).some(h => h.kind === 'overtimeGoal'), false);
  assert.ok(api.highlights(m, b).some(h => h.kind === 'overtimeGoal' && h.t === 44));
  m.events.push({type:'save',t:42,frame:2520,player:a});
  assert.ok(api.highlights(m, a).some(h => h.kind === 'clutchSave' && h.t === 42));
  m.overtimeStart = 44;
  assert.ok(api.highlights(m, b).some(h => h.kind === 'overtimeGoal' && h.t === 44));
});

test('goal paths start at the last touch and always attack the same way', () => {
  const t = [0, 1, 2, 3, 4], model = { id: 'M', players: [{ id: 'a', name: 'A', team: 0 }, { id: 'b', name: 'B', team: 1 }], touches: [{ t: 2, player: 'a' }, { t: 3, player: 'b' }],
    tracks: { t, ball: [0, 0, 90, 0, 0, 90, 100, 1000, 200, 100, 3000, 300, 100, 5200, 100] }, goals: [{ t: 4, scorer: 'a', team: 0 }] };
  const { goalPaths } = require('../src/lib/rl/analysis');
  const [mine] = goalPaths(model, 'a'), [against] = goalPaths(model, 'b');
  assert.deepEqual(mine.path[0], [1000, 100, 200]); assert.equal(mine.mine, true); assert.equal(mine.path.length, 3);
  assert.deepEqual(against.path.at(-1), [-5200, -100, 100]); assert.equal(against.ours, false);
});
