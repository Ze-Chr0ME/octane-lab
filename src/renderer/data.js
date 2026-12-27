'use strict';
// Everything the pages compute from match summaries: arena and mode names, stat definitions, filters and charts.
// Known arena codes; new arenas get a readable name from the code itself.
const ARENAS = {
  stadium_p: 'DFH Stadium', stadium_day_p: 'DFH Stadium (Day)', stadium_10a_p: 'DFH Stadium (10th Anniversary)', stadium_foggy_p: 'DFH Stadium (Stormy)',
  stadium_winter_p: 'DFH Stadium (Snowy)', eurostadium_p: 'Mannfield', eurostadium_night_p: 'Mannfield (Night)', eurostadium_rainy_p: 'Mannfield (Stormy)',
  eurostadium_snownight_p: 'Mannfield (Snowy)', eurostadium_dusk_p: 'Mannfield (Dusk)', cs_p: 'Champions Field', cs_day_p: 'Champions Field (Day)',
  cs_hw_p: 'Rivals Arena', trainstation_p: 'Urban Central', trainstation_night_p: 'Urban Central (Night)', trainstation_dawn_p: 'Urban Central (Dawn)',
  underwater_p: 'AquaDome', underwater_grs_p: 'AquaDome (Salty Shallows)', neotokyo_standard_p: 'Neo Tokyo', neotokyo_arcade_p: 'Neo Tokyo (Arcade)',
  neotokyo_toon_p: 'Neo Tokyo (Comic)', utopiastadium_p: 'Utopia Coliseum', utopiastadium_dusk_p: 'Utopia Coliseum (Dusk)',
  utopiastadium_snow_p: 'Utopia Coliseum (Snowy)', wasteland_p: 'Wasteland', wasteland_s_p: 'Wasteland', wasteland_grs_p: 'Wasteland (Pitched)',
  wasteland_night_s_p: 'Wasteland (Night)', farm_p: 'Farmstead', farm_grs_p: 'Farmstead (Pitched)', farm_night_p: 'Farmstead (Night)', park_p: 'Beckwith Park',
  park_night_p: 'Beckwith Park (Midnight)', park_rainy_p: 'Beckwith Park (Stormy)', chn_stadium_p: 'Forbidden Temple', chn_stadium_day_p: 'Forbidden Temple (Day)',
  beach_p: 'Salty Shores', beach_night_p: 'Salty Shores (Night)', arc_standard_p: 'Starbase ARC', arc_darc_p: 'Starbase ARC (Aftermath)', outlaw_p: 'Deadeye Canyon',
  outlaw_oasis_p: 'Deadeye Canyon (Oasis)', ff_dusk_p: 'Estadio Vida (Dusk)', uf_day_p: 'Futura Garden', music_p: 'Neon Fields', street_p: 'Sovereign Heights',
};
const arena = code => ARENAS[String(code || '').toLowerCase()] || String(code || '?').replace(/_p$/i, '').split('_').filter(Boolean)
  .map((w, i) => { const s = w.toLowerCase().replace(/^\w/, c => c.toUpperCase()); return i ? `(${s})` : s; }).join(' ').replace(/\) \(/g, ', ');

// ---------- Modes ----------
// Page order: 3v3, 2v2, 1v1, 4v4, then the extra modes. [key, name, players, playlist name pattern]
const MODES = [
  ['standard', 'Standard', '3v3'], ['doubles', 'Doubles', '2v2'], ['duel', 'Duel', '1v1'], ['chaos', 'Chaos', '4v4'], ['heatseeker', 'Heatseeker', '3v3'], ['hoops', 'Hoops', '2v2'],
  ['dropshot', 'Dropshot', '3v3'], ['rumble', 'Rumble', '3v3'], ['snowday', 'Snow Day', '3v3'], ['tournament', 'Tournaments', '3v3'],
];
const modeKey = m => {
  if (/private|offline|local|exhibition|season/i.test(m.matchType || '') || m.playlist?.category === 'private') return 'private';
  const c = m.playlist?.category;
  return MODES.some(x => x[0] === c) ? c : c && c !== 'other' ? c : m.playlist ? 'other' : { 1: 'duel', 2: 'doubles', 3: 'standard', 4: 'chaos' }[m.teamSize] || 'other';
};
const modeInfo = key => MODES.find(x => x[0] === key) || [key, key === 'private' ? 'Private matches' : 'Other modes', '—'];
const isRanked = m => !!m.playlist?.ranked;
const modeName = m => { const k = modeKey(m); return m.playlist?.name || (k === 'private' ? 'Private' : modeInfo(k)[1]); };
const PERIODS = [['all', 'All time'], ['10', 'Last 10 matches'], ['30', 'Last 30 matches'], ['7d', 'Last 7 days'], ['30d', 'Last 30 days'], ['365d', 'Last year']];
function inPeriod(list, period) {
  if (/d$/.test(period)) { const since = Date.now() - parseInt(period, 10) * 864e5; return list.filter(m => Date.parse(m.date) >= since); }
  return period === 'all' ? list : list.slice(0, +period);
}
// The mode and period pickers shared by Overview, Stats and Compare.
const inMode = (list, mode) => list.filter(m => mode === 'all' || modeKey(m) === mode.split(':')[0] && (!mode.includes(':') || isRanked(m) === mode.endsWith(':ranked')));
const filtered = (list = S.list) => inPeriod(inMode(list, S.mode), S.period);
function modeOptions(list = S.list) {
  const out = [['all', 'All modes', list.length]];
  for (const key of [...MODES.map(m => m[0]), 'private', 'other']) {
    const ms = list.filter(m => modeKey(m) === key), ranked = ms.filter(isRanked).length; if (!ms.length) continue;
    const [, name, vs] = modeInfo(key), label = vs === '—' ? name : `${vs} ${name}`; out.push([key, label, ms.length]);
    if (ranked && ranked < ms.length) out.push([`${key}:ranked`, `${label}, ranked`, ranked], [`${key}:casual`, `${label}, casual`, ms.length - ranked]);
  }
  return out;
}
const filterTools = () => {
  const modes = modeOptions(); if (!modes.some(m => m[0] === S.mode)) S.mode = 'all';
  return h('div', { class: 'row' }, picker('Mode', modes, S.mode, v => { S.mode = v; redraw(); }), picker('Period', PERIODS, S.period, v => { S.period = v; redraw(); }));
};

// ---------- Numbers ----------
const sumOf = (list, f) => list.reduce((s, m) => s + (f(m) || 0), 0);
const meanOf = (list, f) => { let s = 0, n = 0; for (const m of list) { const v = f(m); if (v != null && Number.isFinite(v)) { s += v; n++; } } return n ? s / n : null; };
const minutesOf = m => Math.max(0.5, (m.me?.timePlayed || m.duration || 300) / 60);
const byTime = (list, f) => { let s = 0, w = 0; for (const m of list) { const v = f(m); if (v == null || !Number.isFinite(v)) continue; const t = minutesOf(m); s += v * t; w += t; } return w ? s / w : null; };
const record = list => { const w = list.filter(m => m.won === true).length, l = list.filter(m => m.won === false).length; return { n: list.length, w, l, rate: w + l ? w / (w + l) : null, rating: byTime(list, m => m.me.rating) }; };
// One definition per stat: v = one match, agg = a list of matches, total = lifetime sum (null when a total means nothing).
const count = (id, label, v, more = {}) => ({ id, label, d: 2, v, agg: l => meanOf(l, v), total: l => sumOf(l, v), ...more });
const share = (id, label, v, more = {}) => ({ id, label, d: 0, u: '%', v, agg: l => byTime(l, v), total: null, ...more });
const ratio = (id, label, a, b, more = {}) => ({ id, label, d: 0, u: '%', v: m => (b(m) ? 100 * a(m) / b(m) : null), agg: l => { const n = sumOf(l, b); return n ? 100 * sumOf(l, a) / n : null; }, total: null, ...more });
// Every ball hit on the floor counts as a shot in Dropshot, so shot stats leave that mode out.
const shotsIn = m => (modeKey(m) === 'dropshot' ? null : m.me.shots);
const feat = k => m => (m.feats ? m.feats.kinds?.[k] || 0 : null), mech = k => m => m.me.mechanics?.[k];
// Never demolished counts as one death, so K/D stays a number; no demolitions either way is no K/D at all.
const kdOf = l => { const k = sumOf(l, m => m.me.demos), d = sumOf(l, m => m.me.demosTaken); return k || d ? k / Math.max(1, d) : null; };
const KD = { id: 'kd', label: 'K/D', d: 2, v: m => kdOf([m]), agg: kdOf, total: null, tip: 'Demolitions for every time you were demolished.' };
const STATS = [
  ['Scoring', [
    share('rating', 'Rating', m => m.me.rating, { d: 2, u: '', tip: 'Compared with everyone in the lobby. 1.00 is average.' }), count('score', 'Score', m => m.me.score, { d: 0 }), count('goals', 'Goals', m => m.me.goals), count('assists', 'Assists', m => m.me.assists), count('shots', 'Shots', shotsIn, { tip: 'Dropshot is left out: every hit on the floor counts as a shot there.' }),
    ratio('shooting', 'Shooting', m => (shotsIn(m) == null ? 0 : m.me.goals), shotsIn, { tip: 'Goals per shot on goal, Dropshot left out.' }), count('aerialGoal', 'Aerial goals', feat('aerialGoal')), count('longGoal', 'Long-range goals', feat('longGoal')),
    { id: 'goalSpeed', label: 'Hardest goal', d: 0, u: ' km/h', v: m => m.feats?.topGoalSpeed, agg: l => meanOf(l, m => m.feats?.topGoalSpeed), total: null, tip: 'Ball speed of your hardest goal in a match.' },
  ]],
  ['Defence', [
    count('saves', 'Saves', m => m.me.saves), count('epicSave', 'Epic saves', feat('epicSave')), count('clears', 'Clears', mech('clears')), count('conceded', 'Goals conceded', m => m.score?.theirs, { low: true, tip: 'By your whole team.' }),
    ratio('clean', 'Clean sheets', m => (m.score?.theirs === 0 ? 1 : 0), () => 1),
  ]],
  ['Boost', [
    share('bpm', 'Boost used per minute', m => m.me.boost?.bpm, { u: '', tip: 'A full tank is 100.' }), share('avgBoost', 'Average boost in tank', m => m.me.boost?.avg, { u: '' }), share('zero', 'Time on 0 boost', m => m.me.boost?.pctZero, { d: 1, low: true }), share('full', 'Time on 100 boost', m => m.me.boost?.pctFull, { d: 1 }),
    count('big', 'Big pads', m => m.me.boost?.bigPads, { d: 1 }), count('small', 'Small pads', m => m.me.boost?.smallPads, { d: 1 }), count('stolen', 'Stolen big pads', m => m.me.boost?.stolen, { tip: "Taken on the opponents' half." }),
  ]],
  ['Movement', [
    share('speed', 'Average speed', m => (m.me.movement?.avgSpeed == null ? null : m.me.movement.avgSpeed * 0.036), { u: ' km/h' }), share('supersonic', 'Time supersonic', m => m.me.movement?.pctSupersonic, { d: 1 }), share('air', 'Time in the air', m => (m.me.movement ? (m.me.movement.pctLowAir || 0) + (m.me.movement.pctHighAir || 0) : null), { d: 1 }),
    share('highAir', 'Time high in the air', m => m.me.movement?.pctHighAir, { d: 1 }), count('distance', 'Distance driven', m => (m.me.movement?.distance || 0) / 1e5, { d: 1, u: ' km' }),
  ]],
  ['Positioning', [
    share('behind', 'Time behind the ball', m => m.me.positioning?.pctBehindBall, { tip: 'Between the ball and your own goal.' }), share('def', 'Time in your third', m => m.me.positioning?.pctDefThird), share('mid', 'Time in the middle third', m => m.me.positioning?.pctMidThird), share('off', 'Time in the attacking third', m => m.me.positioning?.pctOffThird),
    share('dist', 'Distance to the ball', m => (m.me.positioning?.avgDistToBall == null ? null : m.me.positioning.avgDistToBall / 100), { u: ' m' }), count('touches', 'Touches', m => m.me.touches, { d: 1 }),
  ]],
  ['Rotation', [
    share('first', 'Time as first man', m => m.me.rotation?.pctFirst), share('second', 'Time as second man', m => m.me.rotation?.pctSecond), share('third', 'Time as last man', m => m.me.rotation?.pctThird),
    share('commits', 'Double commits per minute', m => m.me.rotation?.doubleCommitsPerMin, { d: 2, u: '', low: true, tip: 'Two teammates within 8 m of the ball at once.' }),
  ]],
  ['Kickoffs', [
    ratio('kickFirst', 'First touch for your team', m => m.kickoffs?.firstTouch || 0, m => m.kickoffs?.touchKnown || 0), ratio('kickMine', 'First touch when you go', m => m.kickoffs?.wentFirst || 0, m => m.kickoffs?.wentKnown || 0), ratio('kickWent', 'Kickoffs you went for', m => m.kickoffs?.went || 0, m => m.kickoffs?.n || 0),
    count('kickFor', 'Goals within 5 s, for', m => m.kickoffs?.goalsFor), count('kickAgainst', 'Goals within 5 s, against', m => m.kickoffs?.goalsAgainst, { low: true }),
  ]],
  ['Mechanics', [
    count('aerialHits', 'Aerial hits', mech('aerialHits'), { d: 1 }), count('flipResets', 'Flip resets', mech('flipResets')), count('centers', 'Centers', mech('centers')), count('dodges', 'Dodges', mech('dodges'), { d: 1 }),
    count('demos', 'Demolitions', m => m.me.demos), count('demoed', 'Times demolished', m => m.me.demosTaken, { low: true }), KD,
  ]],
];
const STAT = Object.fromEntries(STATS.flatMap(([, l]) => l).map(s => [s.id, s]));
const show = (s, v) => fix(v, s.d, s.u || '');

// ---------- Charts ----------
function spark(values, w = 130, H = 26) {
  const v = values.filter(x => x != null && Number.isFinite(x)); if (v.length < 2) return null;
  const lo = Math.min(...v), span = Math.max(...v) - lo || 1;
  return svg('svg', { class: 'spark', viewBox: `0 0 ${w} ${H}`, 'aria-hidden': 'true' }, svg('path', { d: v.map((y, i) => `${i ? 'L' : 'M'}${(i / (v.length - 1) * (w - 4) + 2).toFixed(1)} ${(H - 3 - (y - lo) / span * (H - 6)).toFixed(1)}`).join(''), fill: 'none', stroke: css('--lit'), 'stroke-width': 1.6, 'stroke-linejoin': 'round' }));
}
// Average of up to `n` equal runs of matches, oldest first: a trend that is readable with few or many matches.
const trend = (list, stat, n = 14) => { const ms = [...list].reverse(), size = Math.max(1, Math.ceil(ms.length / n)), out = []; for (let i = 0; i < ms.length; i += size) out.push(stat.agg(ms.slice(i, i + size))); return out; };
// One point per match in a zigzag, like the logo. Filled = win, hollow = loss. Hover or focus for details, click to open.
function formChart(list, stat, { height = 190, base = null } = {}) {
  const ms = [...list].reverse().filter(m => stat.v(m) != null), host = h('div', { class: 'form' }); if (ms.length < 2) return h('p', { class: 'muted', style: { padding: '24px 0' } }, 'Needs at least two matches.');
  const draw = () => {
    const W = host.clientWidth || 1200, pad = 14, vals = ms.map(stat.v), lo = Math.min(...vals, base ?? Infinity), hi = Math.max(...vals, base ?? -Infinity), span = hi - lo || 1;
    const X = i => pad + 34 + i / (ms.length - 1) * (W - 2 * pad - 34), Y = v => height - pad - (v - lo) / span * (height - 2 * pad), tip = h('div', { class: 'tip', hidden: true });
    const over = i => () => { const m = ms[i]; tip.replaceChildren(h('b', {}, show(stat, vals[i])), ` ${m.won ? 'Win' : m.won === false ? 'Loss' : 'No result'} ${m.score.mine}:${m.score.theirs}, ${modeName(m)}, ${day(m.date)}`); tip.hidden = false;
      const half = tip.offsetWidth / 2; tip.style.left = `${clamp(X(i), half, W - half)}px`; tip.style.top = `${Y(vals[i])}px`; }, out = () => { tip.hidden = true; };
    const r = ms.length > 45 ? 3 : 5;
    host.replaceChildren(svg('svg', { viewBox: `0 0 ${W} ${height}`, role: 'group', 'aria-label': `${stat.label} per match`, style: `height:${height}px` },
      [hi, base, lo].filter((v, i, a) => v != null && a.findIndex(x => x != null && Math.abs(Y(x) - Y(v)) < 13) === i).map(v => [svg('line', { x1: pad + 34, x2: W - pad, y1: Y(v), y2: Y(v), stroke: css('--line'), 'stroke-dasharray': v === base ? '4 5' : null }), Object.assign(svg('text', { x: 0, y: Y(v) + 4, fill: css('--faint'), 'font-size': 12 }), { textContent: fix(v, stat.d) })]).flat(),
      svg('path', { d: vals.map((v, i) => `${i ? 'L' : 'M'}${X(i).toFixed(1)} ${Y(v).toFixed(1)}`).join(''), fill: 'none', stroke: css('--lit'), 'stroke-width': 2, 'stroke-linejoin': 'round' }),
      ms.map((m, i) => svg('circle', { cx: X(i), cy: Y(vals[i]), r, fill: m.won ? css('--lit') : css('--bg'), stroke: css('--lit'), 'stroke-width': 1.8, tabindex: 0, role: 'link', 'aria-label': `${show(stat, vals[i])}, ${m.won ? 'win' : 'loss'}, ${day(m.date)}`,
        onmouseenter: over(i), onmouseleave: out, onfocus: over(i), onblur: out, onclick: () => go('match', m.id), onkeydown: e => { if (e.key === 'Enter') go('match', m.id); } }))), tip);
  };
  let w = 0; new ResizeObserver(() => requestAnimationFrame(() => { if (host.clientWidth && host.clientWidth !== w) { w = host.clientWidth; draw(); } })).observe(host);
  return host;
}

// ---------- Loading ----------
async function loadAll() {
  const who = S.who, [me, list, progress] = await Promise.all([api.profile(), api.summaries(who || undefined), api.progress(who || undefined)]);
  if (who !== S.who) return;
  S.me = me; S.list = list.filter(m => m.me); S.progress = progress; if (who) S.whoName = S.list[0]?.me.name || S.whoName;
}
async function viewPlayer(id, name) {
  S.who = !id || id === S.me?.id ? null : id; S.whoName = name || ''; S.list = null; S.progress = null; S.mode = 'all'; S.period = 'all';
  paintTop(); go('overview'); render(); await guard(loadAll); paintTop(); render();
}
const watch = async (matchId, highlightId) => { try { await api.watchInGame(matchId, highlightId); toast('Rocket League is opening this moment'); } catch (e) { toast(errText(e), 'error'); } };
