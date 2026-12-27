'use strict';
// One match: scoreboard, timeline, goals conceded, heatmap, 2D replay and highlights, from any player's point of view.
const M = { id: null, pov: null, seek: null, wide: false, sort: ['rating', -1], heat: 'me', speed: 1, picked: new Set() };
const TABS = [['scoreboard', 'Scoreboard'], ['timeline', 'Timeline'], ['conceded', 'Goals conceded'], ['heatmap', 'Heatmap'], ['replay', '2D replay'], ['highlights', 'Highlights']];
const cacheOf = (fn, max = 6) => { const c = new Map(); const get = (...a) => { const k = a.join('|'); if (!c.has(k)) { c.set(k, fn(...a).catch(e => { c.delete(k); throw e; })); if (c.size > max) c.delete(c.keys().next().value); } return c.get(k); }; get.clear = () => c.clear(); return get; };
const loadMatch = cacheOf((id, who) => api.match(id, who || undefined)), loadReplay = cacheOf(id => api.replay(id), 3);
const openMoment = (id, moment) => { M.seek = { id, t: moment.start ?? Math.max(0, moment.t - 7) }; go('match', id, 'replay'); };

PAGES.match = { render(root, id, tab = 'scoreboard') {
  if (M.id !== id) { M.id = id; M.pov = S.who; M.picked.clear(); }
  const host = later(async () => { const d = await loadMatch(id, M.pov); return matchView(d, id, tab); });
  root.append(h('a', { class: 'link small', href: '#/matches' }, 'All matches'), host);
} };
function matchView(d, id, tab) {
  const s = d.summary, me = s.me, players = d.scoreboard.teams.flatMap(t => t.players), names = new Map(players.map(p => [p.id, p])), who = x => names.get(x)?.name || 'Unknown';
  const ctx = { d, id, s, me, names, who, setTab: t => go('match', id, t), jump: t => { M.seek = { id, t: Math.max(0, t) }; go('match', id, 'replay'); } };
  const views = { scoreboard: scoreboardTab, timeline: timelineTab, conceded: concededTab, heatmap: heatmapTab, replay: replayTab, highlights: highlightsTab };
  return [
    h('header', { class: 'mhead' },
      hud({ duration: d.duration, ...s }, 'big'),
      h('div', { style: { minWidth: 0 } }, h('h1', { class: 'ell' }, modeName(s)), h('p', { class: 'muted', style: { margin: '6px 0 14px' } }, [s.won ? 'Won' : s.won === false ? 'Lost' : null, s.overtime ? 'after overtime' : s.forfeit ? 'by forfeit' : null].filter(Boolean).join(' '), `, ${arena(d.map)}, ${when(d.date)}, ${dur(d.duration)} of play`),
        me ? h('div', { class: 'kv' }, [['Goals', me.goals], ['Assists', me.assists], ['Saves', me.saves], ['Shots', me.shots], ['Boost per minute', fix(me.boost?.bpm)], ['Rating', rate(me.rating)], [KD.label, show(KD, KD.v(s)), KD.tip]].map(([k, v, title]) => h('div', { title }, h('small', {}, k), h('span', { class: `num ${k === 'Rating' ? rateClass(me.rating) : ''}` }, v)))) : null),
      picker('Seen by', players.filter(p => !p.bot).map(p => [p.id, p.name, TEAM_NAME[p.team]]), me?.id, v => { M.pov = v; M.picked.clear(); redraw(); })),
    tabs(TABS.map(([k, l]) => [k, l, k === 'highlights' ? d.highlights.length : k === 'conceded' ? d.review.length : 0]), tab, ctx.setTab), views[tab]?.(ctx) || scoreboardTab(ctx)];
}

// ---------- Scoreboard ----------
const mv = p => (p.movement ? (p.movement.pctLowAir || 0) + (p.movement.pctHighAir || 0) : null);
const COLS = [['score', 'Score', p => p.score], ['kd', KD.label, p => KD.v({ me: p }), KD.d, '', KD.tip], ['goals', 'Goals', p => p.goals], ['assists', 'Assists', p => p.assists], ['saves', 'Saves', p => p.saves], ['shots', 'Shots', p => p.shots], ['demos', 'Demos', p => p.demos], ['bpm', 'Boost/min', p => p.boost?.bpm], ['speed', 'Speed', p => p.movement?.avgSpeed * 0.036, 0, '', 'Average, in km/h'], ['rating', 'Rating', p => p.rating, 2, '', '1.00 is the lobby average']];
const MORE = [['touches', 'Touches', p => p.touches], ['avg', 'Avg boost', p => p.boost?.avg], ['zero', 'On 0 boost', p => p.boost?.pctZero, 0, '%'], ['big', 'Big pads', p => p.boost?.bigPads], ['stolen', 'Stolen pads', p => p.boost?.stolen], ['ss', 'Supersonic', p => p.movement?.pctSupersonic, 0, '%'], ['air', 'In the air', mv, 0, '%'], ['behind', 'Behind ball', p => p.positioning?.pctBehindBall, 0, '%'], ['last', 'Last back', p => p.positioning?.pctLastBack, 0, '%'], ['taken', 'Demoed', p => p.demosTaken]];
function scoreboardTab({ d, s, me }) {
  const cols = M.wide ? [...COLS, ...MORE] : COLS, [key, dir] = M.sort, sorter = cols.find(c => c[0] === key) || COLS.at(-1);
  const teams = [...d.scoreboard.teams].sort((a, b) => (b.team === s.team) - (a.team === s.team));
  return [h('div', { class: 'row' }, seg([[false, 'Main stats'], [true, 'All stats']], M.wide, v => { M.wide = v; redraw(); }, 'Columns'), h('span', { class: 'faint small' }, 'Select a player to see the match from their side.')),
    teams.map(t => [h('div', { class: 'team-name' }, h('span', { class: 'num', style: { '--team': teamCss(t.team) } }, t.goals), h('h2', {}, t.team === s.team ? 'Your team' : s.team == null ? TEAM_NAME[t.team] : 'Opponents')),
      h('div', { class: 'scroll-x' }, h('table', { style: M.wide ? { minWidth: '1500px' } : { tableLayout: 'fixed' } }, h('thead', {}, h('tr', {}, h('th', { style: { width: '230px' } }, 'Player'), cols.map(([k, l, , , , tip]) => h('th', { 'aria-sort': k === key ? (dir < 0 ? 'descending' : 'ascending') : null }, h('button', { title: tip, onclick: () => { M.sort = [k, k === key ? -dir : -1]; redraw(); } }, l))))),
        h('tbody', {}, [...t.players].sort((a, b) => dir * ((sorter[2](a) ?? -1) - (sorter[2](b) ?? -1))).map(p => h('tr', { class: `click ${p.id === me?.id ? 'me-row' : ''}`, onclick: () => { if (!p.bot) { M.pov = p.id; redraw(); } } },
          h('td', { class: 'ell' }, p.bot ? p.name : h('button', { onclick: () => { M.pov = p.id; redraw(); } }, p.name), p.bot ? h('span', { class: 'faint' }, '  bot') : null), cols.map(([k, , f, dg = 0, u = '']) => { const v = f(p); return h('td', { class: `num ${k === 'rating' ? rateClass(v) : v === 0 ? 'faint' : ''}` }, fix(v, dg, u)); })))))) ])];
}

// ---------- Timeline ----------
const EVENT = { goal: 'Goal', save: 'Save', epicSave: 'Epic save', shot: 'Shot', demo: 'Demo', kickoff: 'Kickoff' };
const eventText = (e, who) => (e.kind === 'demo' ? `${who(e.player)} demolished ${e.victim ? who(e.victim) : 'a car'}` : e.kind === 'kickoff' ? 'Kickoff' : `${EVENT[e.kind]} by ${who(e.player)}`);
function timelineTab({ d, who, jump }) {
  const goals = d.timeline.filter(e => e.kind === 'goal'), end = Math.max(1, d.detail?.pressure?.bins?.at(-1)?.t1 || 0, d.timeline.at(-1)?.t || 0), shown = M.events || 'main', keep = { main: ['goal', 'save', 'epicSave', 'demo'], all: Object.keys(EVENT) }[shown];
  return [pressure(d.detail?.pressure, end), h('div', { class: 'strip' }, goals.map(g => h('button', { title: `${dur(g.t)}, ${who(g.player)}`, 'aria-label': `Watch the goal at ${dur(g.t)}`, style: { left: `${100 * g.t / end}%`, background: teamCss(g.team) }, onclick: () => jump(g.t - 7) }))),
    h('div', { class: 'row', style: { marginBottom: '8px' } }, seg([['main', 'Goals, saves and demos'], ['all', 'Everything']], shown, v => { M.events = v; redraw(); }, 'Events'), h('span', { class: 'faint small' }, 'Select an event to watch it in the 2D replay.')),
    d.timeline.filter(e => keep.includes(e.kind)).map(e => h('button', { class: 'event', onclick: () => jump(e.t - 5) }, h('span', { class: 'num faint' }, dur(e.t)), h('span', { class: e.kind === 'kickoff' ? 'faint' : 'who', style: { '--c': teamCss(e.team) } }, eventText(e, who)), e.score ? h('b', { class: 'num' }, `${e.score[0]} : ${e.score[1]}`) : h('span')))];
}
function pressure(p, end) { // which half the ball was in, over time
  const bins = p?.bins || []; if (bins.length < 3) return null;
  const W = 1000, H = 90, x = t => (t / end * W).toFixed(1), y = b => ((b.share[0] || 0) - (b.share[1] || 0)) * H / 2, area = f => `M0 ${H / 2}` + bins.map(b => `L${x((b.t0 + b.t1) / 2)} ${(H / 2 - f(y(b))).toFixed(1)}`).join('') + `L${x(end)} ${H / 2}Z`;
  return h('div', {}, h('div', { class: 'row small' }, h('span', { class: 'team-key', style: { '--c': 'var(--blue)' } }, 'Blue attacking'), h('span', { class: 'team-key', style: { '--c': 'var(--orange)' } }, 'Orange attacking')), svg('svg', { viewBox: `0 0 ${W} ${H}`, preserveAspectRatio: 'none', style: `width:100%;height:${H}px`, role: 'img', 'aria-label': 'Which half the ball was in over time' },
    svg('path', { d: area(v => Math.max(0, v)), style: 'fill:var(--blue);opacity:.75' }), svg('path', { d: area(v => Math.min(0, v)), style: 'fill:var(--orange);opacity:.75' }), svg('line', { x1: 0, x2: W, y1: H / 2, y2: H / 2, style: 'stroke:var(--line-2)' })));
}

// ---------- Goals conceded ----------
const TAGS = { noBoost: ['Low boost', 'Under 15 boost two seconds before the goal'], doubleCommit: ['Double commit', 'You and a teammate both went for the ball'], aheadOfBall: ['Ahead of the ball', "You were between the ball and the opponents' goal"], demoed: ['Demolished', 'You were demolished just before the goal'],
  outOfPosition: ['Out of position', 'You were in the attacking third'], overcommit: ['Overcommitted', 'You touched the ball shortly before and ended up ahead of it'], teammateLastBack: ['Teammate was last back', 'A teammate was the last defender'], missedSave: ['Missed save', 'You were in goal and touched the ball just before it went in'] };
function concededTab({ d, me, names, who, jump }) {
  if (!d.review.length) return empty('Nothing to review', 'Your team conceded no goals in this match.');
  return [h('p', { class: 'muted', style: { marginBottom: '26px' } }, 'Where everyone was two seconds before each goal. You are the ringed car.'), h('div', { class: 'concede' }, d.review.map(x => {
    const snap = x.snapshot || {}, cars = Object.entries(snap.cars || {}).filter(c => c[1]);
    const field = fieldCanvas((ctx, P) => { for (const [id, c] of cars) { const [px, py] = P(c[0], c[1]); ctx.fillStyle = TEAM[names.get(id)?.team ?? 0]; dot(ctx, px, py, id === me?.id ? 7 : 5.5); if (id === me?.id) { ctx.strokeStyle = css('--fg'); ctx.lineWidth = 2; ctx.stroke(); } } if (snap.ball) { ctx.fillStyle = css('--fg'); dot(ctx, ...P(snap.ball[0], snap.ball[1]), 4.5); } },
      { layout: layoutOf(d.map, [...cars.flatMap(c => [c[1][0], c[1][1], 0]), ...(snap.ball ? [snap.ball[0], snap.ball[1], 0] : [])]) });
    return h('article', {}, h('div', { class: 'row', style: { marginBottom: '12px' } }, h('h2', { class: 'grow ell name' }, `${dur(x.t)}, ${who(x.scorer)}`), h('button', { class: 'link small', onclick: () => jump(x.t - 8) }, 'Watch')), field,
      h('div', { class: 'tags' }, x.tags.length ? x.tags.map(t => h('span', { class: 'tag', title: TAGS[t]?.[1] }, TAGS[t]?.[0] || t)) : h('span', { class: 'tag ok' }, 'Nothing you did wrong')),
      h('div', { class: 'row muted small' }, `${x.myBoost == null ? 'Unknown' : Math.round(x.myBoost)} boost`, h('span', {}, `${x.myDist == null ? '—' : Math.round(x.myDist / 100)} m from your goal`), h('span', { class: 'ell' }, `Last back: ${x.wasLastBack ? 'you' : x.lastBack ? who(x.lastBack) : '—'}`)));
  }))];
}

// ---------- Heatmap ----------
function heatmapTab({ d, id, me, names }) {
  const kind = M.heat, team = names.get(me?.id)?.team;
  return [h('div', { class: 'row', style: { marginBottom: '20px' } }, seg([['me', me?.name || 'Player'], ['team', 'Team'], ['ball', 'Ball'], ['touches', 'Touches']], kind, v => { M.heat = v; redraw(); }, 'Show')), later(async () => {
    const r = await loadReplay(id), pts = [], ball = r.tracks?.ball, add = a => { for (let i = 0; i + 1 < (a?.length || 0); i += 3) if (a[i] != null) pts.push([a[i], a[i + 1]]); };
    if (kind === 'ball') add(ball); else if (kind === 'touches') { for (const t of r.touches || []) { const i = sampleAt(r.tracks, t.t) * 3; if (t.player === me?.id && ball?.[i] != null) pts.push([ball[i], ball[i + 1]]); } }
    else for (const [pid, c] of Object.entries(r.tracks?.cars || {})) if (kind === 'me' ? pid === me?.id : names.get(pid)?.team === team) add(c.p);
    return fieldCanvas((ctx, P, box) => drawHeat(ctx, P, box, pts, kind === 'touches'), { layout: trackLayout(d.map, r.tracks) });
  })];
}

// ---------- 2D replay ----------
function replayTab({ d, id, me, names, who }) {
  return later(async () => {
    const r = await loadReplay(id), tr = r.tracks || {}, ts = tr.t || []; if (!ts.length) return empty('No movement data', 'This replay has no car positions.');
    const t0 = ts[0], t1 = ts.at(-1), first = d.kickoffs[0]?.t ?? ts[Math.max(0, ts.findIndex((_, i) => tr.ball?.[i * 3] != null))], st = { t: clamp(M.seek?.id === id ? M.seek.t : first, t0, t1), playing: false, last: 0 }; M.seek = null;
    const field = fieldCanvas((ctx, P) => {
      const i = sampleAt(tr, st.t), b = tr.ball, fg = css('--fg'); ctx.textAlign = 'center'; ctx.font = '600 13px Saira, "Exo 2", "Segoe UI", sans-serif';
      for (const [pid, c] of Object.entries(tr.cars || {})) {
        const x = c.p?.[i * 3], y = c.p?.[i * 3 + 1]; if (x == null) continue;
        const info = names.get(pid), [px, py] = P(x, y), boost = c.boost?.[i];
        ctx.save(); ctx.translate(px, py); ctx.rotate((c.yaw?.[i] ?? 0) * Math.PI / 180); // Unreal yaw turns from +x (screen up) towards +y (screen right)
        ctx.fillStyle = TEAM[info?.team ?? 0]; ctx.beginPath(); ctx.moveTo(0, -10); ctx.lineTo(6.500, 7); ctx.lineTo(-6.500, 7); ctx.closePath(); ctx.fill(); if (pid === me?.id) { ctx.strokeStyle = fg; ctx.lineWidth = 1.8; ctx.stroke(); } ctx.restore();
        ctx.fillStyle = fg; ctx.fillText(info?.name || '', px, py - 15);
        if (boost != null) { ctx.fillStyle = css('--line-2'); ctx.fillRect(px - 13, py + 13, 26, 3); ctx.fillStyle = '#e8b93c'; ctx.fillRect(px - 13, py + 13, 26 * boost / 100, 3); }
      }
      if (b?.[i * 3] != null) { ctx.fillStyle = fg; ctx.globalAlpha = 0.3; for (let k = Math.max(0, i - 15); k < i; k++) if (b[k * 3] != null) dot(ctx, ...P(b[k * 3], b[k * 3 + 1]), 1.6); ctx.globalAlpha = 1; dot(ctx, ...P(b[i * 3], b[i * 3 + 1]), 5 + Math.min(6, (b[i * 3 + 2] || 0) / 300)); }
    }, { layout: trackLayout(d.map, tr) });
    const slider = h('input', { type: 'range', min: t0, max: t1, step: 0.1, 'aria-label': 'Replay time', oninput: () => { st.t = +slider.value; paint(); } }), time = h('span', { class: 'num nowrap' }), score = h('span', { class: 'num', style: { fontSize: '26px', fontWeight: 800, fontStyle: 'italic' } }), feed = h('div', { class: 'feed' });
    const events = d.timeline.filter(e => ['goal', 'demo', 'save', 'epicSave'].includes(e.kind)), marks = [...d.goals.map(g => Math.max(t0, g.t - 6)), ...d.kickoffs.map(k => k.t)].sort((a, b) => a - b);
    const playBtn = h('button', { class: 'btn primary', style: { width: '92px', justifyContent: 'center' }, onclick: () => { st.playing = !st.playing; st.last = 0; if (st.playing && st.t >= t1) st.t = t0; paint(); if (st.playing) requestAnimationFrame(tick); } });
    const speeds = h('div'), paintSpeed = () => speeds.replaceChildren(seg([0.5, 1, 2, 4].map(v => [v, `${v}×`]), M.speed, v => { M.speed = v; paintSpeed(); }, 'Speed')); paintSpeed();
    function paint() {
      slider.value = st.t; slider.style.setProperty('--at', `${100 * (st.t - t0) / Math.max(0.1, t1 - t0)}%`); time.textContent = `${dur(st.t - t0)} / ${dur(t1 - t0)}`; playBtn.textContent = st.playing ? 'Pause' : 'Play';
      const sc = [0, 0]; for (const g of d.goals) if (g.t <= st.t) sc[g.team]++;
      score.replaceChildren(h('span', { style: { color: teamCss(0) } }, sc[0]), ' : ', h('span', { style: { color: teamCss(1) } }, sc[1]));
      feed.replaceChildren(...events.filter(e => e.t <= st.t && e.t > st.t - 5).slice(-4).map(e => h('div', { style: { borderColor: teamCss(e.team ?? 0) } }, eventText(e, who)))); field.repaint();
    }
    function tick(now) { if (!st.playing || !field.isConnected) return; if (st.last) st.t = Math.min(t1, st.t + (now - st.last) / 1000 * M.speed); st.last = now; if (st.t >= t1) st.playing = false; paint(); if (st.playing) requestAnimationFrame(tick); }
    const onkey = e => {
      const f = document.activeElement; if (e.ctrlKey || e.altKey || e.metaKey || document.querySelector('dialog[open], .pop') || (/^(INPUT|TEXTAREA|SELECT)$/.test(f?.tagName) && f !== slider)) return;
      if (e.key === ' ') { if (f?.tagName === 'BUTTON') return; playBtn.click(); } else if (e.key === 'ArrowLeft' || e.key === 'ArrowRight') st.t = clamp(st.t + (e.key === 'ArrowLeft' ? -1 : 1) * (e.shiftKey ? 1 : 5), t0, t1);
      else if (e.key === 'ArrowDown') st.t = marks.find(t => t > st.t + 0.5) ?? st.t; else if (e.key === 'ArrowUp') st.t = marks.findLast(t => t < st.t - 0.5) ?? t0; else return;
      e.preventDefault(); paint();
    };
    // The replay can finish loading after the page was left; then nothing is attached.
    if (location.hash === `#/match/${id}/replay`) { document.addEventListener('keydown', onkey); S.cleanup = () => { st.playing = false; document.removeEventListener('keydown', onkey); }; }
    requestAnimationFrame(paint);
    return [h('div', { class: 'play' }, field, feed), h('div', { class: 'controls' }, playBtn, speeds, h('div', { class: 'scrub' }, slider, d.goals.map(g => h('button', { title: `Goal at ${dur(g.t)}`, 'aria-label': `Goal at ${dur(g.t)}`, style: { left: `${100 * (g.t - t0) / (t1 - t0)}%`, background: teamCss(g.team) }, onclick: () => { st.t = Math.max(t0, g.t - 6); paint(); } }))), time, score),
      h('p', { class: 'faint small', style: { marginTop: '12px' } }, 'Space plays and pauses. Left and right move 5 seconds, or 1 with Shift. Up and down jump between goals and kickoffs.')];
  });
}

// ---------- Highlights ----------
function highlightsTab({ d, id, me }) {
  if (!d.highlights.length) return empty('No highlights', `${me?.name || 'This player'} has no highlights in this match.`);
  return highlightRows(d.highlights.map(x => ({ ...x, matchId: id, map: d.map, date: d.date })), M.picked, { who: me?.id, where: x => dur(x.t) });
}
