'use strict';
const u = require('./util');
const { scoredReview } = require('./review');
const CEILING_Z = 1850, TRICK_WINDOW = 2.5, BACKBOARD_Y = 4900, BACKBOARD_Z = 800;

function doubleTap(m, touches, me, goal) {
  const [setup, finish] = touches.slice(-2);
  if (setup?.player !== me || finish?.player !== me || goal.t - setup.t > TRICK_WINDOW) return false;
  return u.list(m?.tracks?.t).some((t, i) => {
    if (t <= setup.t || t >= finish.t) return false;
    const pos = u.ball(m, i);
    return pos && Math.abs(pos[1]) > BACKBOARD_Y && pos[2] > BACKBOARD_Z;
  });
}

function timeline(m) {
  const score = [0, 0], rows = [];
  for (const g of u.sorted(m?.goals)) { score[g.team]++; rows.push({ t: g.t, kind: 'goal', team: g.team, player: g.scorer ?? null, score: score.slice() }); }
  for (const e of u.sorted(m?.events)) if (['demo', 'save', 'epicSave', 'shot'].includes(e.type)) {
    const row = { t: e.t, kind: e.type, team: u.player(m, e.player)?.team ?? null, player: e.player ?? null };
    if (e.type === 'demo') row.victim = e.victim ?? null;
    rows.push(row);
  }
  for (const k of u.list(m?.kickoffs)) rows.push({ t: k.t, kind: 'kickoff', team: null, player: null });
  return rows.sort((a, b) => a.t - b.t);
}
function highlights(m, me, { raw = false } = {}) {
  const p = u.player(m, me), out = [];
  if (!p) return out;
  const goals = u.sorted(m?.goals), events = u.sorted(m?.events), touches = u.sorted(m?.touches);
  const scored = scoredReview(m, me), myEvents = events.filter(e => e.player === me), times = u.list(m?.tracks?.t);
  // Event t is replay time; duration is game-clock time, so clip bounds and the clutch window use the replay end.
  // Legacy models (overtime flag, no overtimeStart) cannot place OT in time, so no time is 'in overtime'.
  const end = u.replayEnd(m), start = Math.max(0, Math.min(end, u.num(m?.tracks?.t?.[0]))), inOvertime = t => m.overtimeStart != null && t >= m.overtimeStart;
  // Clutch window closes with the game clock; regulationEnd is null on older models, which fall back to the replay end.
  const clutchEnd = Number.isFinite(m.regulationEnd) ? m.regulationEnd : end;
  const add = (kind, e, stars, label, detail = '', blooper = false) => {
    const id = `${kind}-${e.frame}`;
    if (out.some(h => h.kind === kind && h.player === me && h.id === id)) return;
    out.push({ id, kind, label, stars, t: e.t, start: Math.max(start, Math.min(end, e.t - u.THRESHOLDS.clipBefore)),
      end: Math.max(start, Math.min(end, e.t + u.THRESHOLDS.clipAfter)), player: me, team: p.team, detail, ...(blooper ? { blooper } : {}) });
  };
  for (let n = 0, s = 0; n < goals.length; n++) {
    const g = goals[n];
    const review = g.team === p.team ? scored[s++] : null;
    const since = Math.max(goals[n - 1]?.t ?? 0, ...u.list(m?.kickoffs).filter(k => k.t <= g.t).map(k => k.t));
    const play = touches.filter(t => t.t >= since && t.t <= g.t);
    if (g.assister === me) add('assist', g, 1, 'Assist');
    if (g.team === 1 - p.team && play.at(-1)?.player === me) add('ownGoal', g, 1, 'Own goal', '', true);
    if (review && myEvents.some(e => e.type === 'demo' && e.t >= g.t - 3 && e.t <= g.t)) add('demoGoal', g, 2, 'Demolition leads to a goal');
    if (review && (g.scorer === me || g.assister === me)) {
      const passers = new Set(review.chain.filter(t => t.t >= g.t - 4).map(t => t.player));
      if (passers.size >= 2) add('passingGoal', g, 2, 'Passing play');
    }
    if (g.scorer !== me) continue;
    const touch = play.findLast(t => t.player === me);
    const i = touch ? u.nearest(m, touch.t) : -1, pos = u.car(m, me, i), bp = u.ball(m, i);
    const special = myEvents.filter(e => Math.abs(e.t - g.t) <= 1).map(e => e.type);
    const aerial = (pos && bp && pos[2] > u.THRESHOLDS.aerial && u.dist(pos, bp) <= u.THRESHOLDS.doubleCommit) || special.includes('aerialGoal');
    const long = (bp && u.dist(bp, [0, p.team === 0 ? u.FIELD.halfLength : -u.FIELD.halfLength, 0]) >= u.THRESHOLDS.longGoal) || special.includes('longGoal');
    // Legacy models use the final winning goal as their OT proxy.
    const ot = m.overtimeStart != null ? inOvertime(g.t) : !!m.overtime && g === goals.at(-1) && g.team === m.winner;
    const stars = Math.min(3, 1 + Number(!!aerial) + Number(!!long) + Number(ot));
    add('goal', g, stars, 'Goal', `${g.ballSpeed ?? '?'} km/h`);
    if (aerial) add('aerialGoal', g, stars, 'Aerial goal');
    if (long) add('longGoal', g, stars, 'Long-range goal');
    if (ot) add('overtimeGoal', g, stars, 'Overtime winner');
    if (!review) continue;
    if (myEvents.some(e => e.type === 'flipReset' && e.t >= g.t - 3 && e.t <= g.t)) add('flipResetGoal', g, 3, 'Flip reset goal');
    if (special.includes('bicycleGoal') || special.includes('bicycleHit')) add('bicycleGoal', g, 2, 'Bicycle goal');
    if (touch && times.some((t, i) => t >= touch.t - TRICK_WINDOW && t < touch.t && u.car(m, me, i)?.[2] > CEILING_Z)) {
      add('ceilingShot', g, 3, 'Ceiling shot');
    }
    if (doubleTap(m, play, me, g)) add('doubleTap', g, 3, 'Double tap');
    if (Number.isFinite(m.regulationEnd) && g.t >= m.regulationEnd && (m.overtimeStart == null || g.t < m.overtimeStart)) {
      add('zeroSecondGoal', g, 3, 'Zero-second goal');
    }
    if (g.ballSpeed >= 130) add('powerShot', g, 2, 'Power shot', `${g.ballSpeed} km/h`);
    if (review.solo) add('soloGoal', g, 2, 'Solo goal');
  }
  // A spree chains demos each within multiDemo seconds of the previous one; one multiDemo per spree, anchored on its last demo.
  const demos = myEvents.filter(e => e.type === 'demo'), sprees = [];
  for (const d of demos) { const s = sprees.at(-1); if (s && d.t - s.at(-1).t <= u.THRESHOLDS.multiDemo) s.push(d); else sprees.push([d]); }
  for (const s of sprees) if (s.length >= 2) add('multiDemo', s.at(-1), Math.min(3, s.length), 'Multiple demolitions', `${s.length} demos, each within ${u.THRESHOLDS.multiDemo}s of the last`);
  for (const e of myEvents) {
    if (e.type === 'demo') add('demo', e, 1, 'Demolition');
    if (e.type === 'save' || e.type === 'epicSave') {
      add(e.type, e, e.type === 'epicSave' ? 2 : 1, e.type === 'epicSave' ? 'Epic save' : 'Save');
      const score = [0, 0];
      for (const g of goals) if (g.t < e.t) score[g.team]++;
      if ((inOvertime(e.t) || e.t >= clutchEnd - u.THRESHOLDS.clutch && e.t <= clutchEnd) && score[p.team] >= score[1 - p.team]) add('clutchSave', e, 3, 'Last-second save');
    }
  }
  return (raw ? out : merge(out)).sort((a, b) => a.t - b.t || b.stars - a.stars || a.kind.localeCompare(b.kind));
}
// One moment, one highlight: a goal that is also aerial (or a save that is also epic) within the same second
// keeps only its best label. Earlier in a list = more specific, wins a star tie. The others go in `also`.
const FAMILIES = [
  ['flipResetGoal', 'ceilingShot', 'doubleTap', 'zeroSecondGoal', 'bicycleGoal', 'overtimeGoal', 'aerialGoal', 'longGoal', 'soloGoal', 'powerShot', 'passingGoal', 'demoGoal', 'goal'],
  ['clutchSave', 'epicSave', 'save'],
];
const MERGE_WINDOW = 1;
function merge(list) {
  const family = new Map(FAMILIES.flatMap((f, i) => f.map((k, rank) => [k, [i, rank]])));
  const groups = [], out = [];
  for (const h of [...list].sort((a, b) => a.t - b.t)) {
    const f = family.get(h.kind);
    if (!f) { out.push(h); continue; }
    const g = groups.find(g => g.f === f[0] && g.player === h.player && h.t - g.last <= MERGE_WINDOW);
    if (g) { g.items.push(h); g.last = h.t; } else groups.push({ f: f[0], player: h.player, last: h.t, items: [h] });
  }
  for (const g of groups) {
    const best = g.items.reduce((a, b) => b.stars > a.stars || (b.stars === a.stars && family.get(b.kind)[1] < family.get(a.kind)[1]) ? b : a);
    const rest = g.items.filter(h => h !== best);
    out.push(rest.length ? { ...best, stars: Math.max(...g.items.map(h => h.stars)), detail: best.detail || rest.find(h => h.detail)?.detail || '',
      also: rest.map(h => h.label), kinds: g.items.map(h => h.kind) } : best);
  }
  return out;
}
module.exports = { timeline, highlights };
