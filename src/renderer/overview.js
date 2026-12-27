'use strict';
// Overview: how the latest session went, current form, what is within reach and one thing to work on.
const RATING = STAT.rating;
const sessionOf = id => S.progress.sessions.find(s => s.ids.includes(id));
const byId = id => S.list.find(m => m.id === id);
const ago = d => { const n = Math.round((new Date().setHours(0, 0, 0, 0) - new Date(d).setHours(0, 0, 0, 0)) / 864e5); return n <= 0 ? 'today' : n === 1 ? 'yesterday' : n < 7 ? `${n} days ago` : `on ${day(d)}`; };
const wl = (w, l) => h('span', { class: 'num nowrap' }, h('span', { class: 'w' }, w), h('span', { class: 'faint' }, ' – '), h('span', { class: 'l' }, l));

// A still from your newest clip of the session, or of any session. The video never plays here.
function heroStill(session) {
  const clips = S.who ? [] : S.clips.filter(c => c.kind === 'clip' && c.file).sort((a, b) => session.ids.includes(b.matchId) - session.ids.includes(a.matchId) || /goal|save/i.test(b.title) - /goal|save/i.test(a.title) || String(b.createdAt).localeCompare(String(a.createdAt)));
  if (!clips.length) return null;
  const v = h('video', { src: `${fileUrl(clips[0].file)}#t=${(clips[0].duration / 2).toFixed(1)}`, preload: 'auto', tabindex: -1, 'aria-hidden': 'true', disablepictureinpicture: true, onerror: () => v.remove() }); v.muted = true; return v;
}
PAGES.overview = { render(root) {
  const p = S.progress;
  if (!S.list.length) return root.append(empty('No matches yet', 'Replays you save in Rocket League show up here by themselves. You can also fetch your last matches in one go.', h('button', { class: 'btn primary', onclick: () => $('#get').click() }, ic('down'), 'Get matches')));
  const session = p.sessions[0], last = S.list[0], list = filtered(), rated = session.rating != null ? session.deltas.find(d => d.id === 'rating') : null;
  root.append(
    h('header', { class: 'hero bleed' }, heroStill(session),
      h('div', {}, h('h1', { class: 'res', 'aria-label': `Last session: ${session.wins} won, ${session.losses} lost` }, h('span', {}, session.wins), h('i'), h('span', { class: 'muted' }, session.losses)),
        h('p', {}, h('b', {}, `Last session, ${ago(session.start)}`), h('br'), `${plural(session.wins, 'win')}, ${plural(session.losses, 'loss', 'losses')}. Rated `, h('b', {}, rate(session.rating)), rated ? [', ', h('b', { class: rated.good ? 'good' : 'bad' }, `${fix(Math.abs(rated.now - rated.usual), 2)} ${rated.now > rated.usual ? 'above' : 'below'}`), S.who ? ' their usual' : ' your usual'] : '', '.'),
        h('div', { class: 'row' }, h('a', { class: 'btn primary', href: `#/session/${session.id}` }, 'Session recap'))),
      h('a', { class: 'hud-link', href: `#/match/${last.id}` }, hud(last), h('span', {}, `Last match${last.won ? ' won' : last.won === false ? ' lost' : ''}. ${modeName(last)}, ${arena(last.map)}`))),
    block('Form', filterTools(), formLine(list)),
    h('div', { class: 'cols lead' }, S.who ? null : focusBlock(list), weekBlock()),
    nextTrophies(),
    h('div', { class: 'cols lead' }, block('Recent sessions', null, p.sessions.slice(0, 6).map(s => h('a', { class: 'line', href: `#/session/${s.id}`, style: { gridTemplateColumns: '1fr 70px 60px 90px' } }, h('span', {}, day(s.start), h('span', { class: 'faint' }, `  ${plural(s.ids.length, 'match', 'matches')}`)), wl(s.wins, s.losses), h('span', { class: `num ${rateClass(s.rating)}` }, rate(s.rating)), h('span', { class: 'muted', style: { textAlign: 'right' } }, `${int(s.xp)} XP`)))), modesBlock()),
  );
} };
function formLine(list) {
  const r = record(list), k = S.progress.streak, shown = list.slice(0, 40);
  return [h('div', { class: 'kv', style: { margin: '20px 0 6px' } },
    [['Win rate', r.rate == null ? '—' : `${Math.round(100 * r.rate)}%`], ['Won and lost', wl(r.w, r.l)], ['Rating', rate(r.rating)], ['K/D', show(KD, KD.agg(list)), KD.tip], ['Current streak', Math.abs(k) < 2 ? 'None' : k > 0 ? `${k} wins` : `${-k} losses`]].map(([a, b, title]) => h('div', { title }, h('small', {}, a), h('span', { class: 'num' }, b)))),
  formChart(shown, RATING, { base: 1 }), h('p', { class: 'faint small', style: { marginTop: '8px' } }, `Rating in the last ${plural(shown.length, 'match', 'matches')}. Filled points are wins. 1.00 is the lobby average.`)];
}
function modesBlock() {
  const rows = MODES.map(([key, name, vs]) => [key, vs, name, record(S.list.filter(m => modeKey(m) === key))]).filter(r => r[3].n);
  return block('Modes', null, rows.map(([key, vs, name, r]) => h('button', { class: 'line', style: { gridTemplateColumns: '46px 1fr 70px 48px' }, onclick: () => { S.mode = key; go('stats'); } },
    h('span', { class: 'num' }, vs), h('span', { class: 'muted' }, name), wl(r.w, r.l), h('span', { class: `num ${winClass(r.w, r.w + r.l)}`, style: { textAlign: 'right' } }, r.rate == null ? '—' : `${Math.round(100 * r.rate)}%`))));
}
// Closest to the next tier first; trophies not started yet come last.
const nearest = () => S.progress.trophies.filter(t => t.next != null).sort((a, b) => (b.value - b.from) / (b.next - b.from) - (a.value - a.from) / (a.next - a.from) || b.value - a.value);
function nextTrophies() {
  return block('Next trophies', 'Closest to the next tier', h('div', { class: 'trophies' }, nearest().slice(0, 3).map(t => { const tier = S.progress.tiers[t.tier];
    return h('button', { class: `trophy t-${tier.id}`, onclick: () => trophyDialog(t) }, badge(t, S.progress.tiers[t.tier - 1]?.id), h('div', { class: 'body' }, h('h3', {}, t.name), h('div', { class: 'muted small' }, t.desc), bar((t.value - t.from) / (t.next - t.from)), h('div', { class: 'tier-line' }, h('span', { class: 'tier-name' }, tier.name), `${fix(t.value, t.digits)} of ${fix(t.next)} ${t.unit}`))); })));
}
const challengeRow = c => h('div', { class: `challenge ${c.done ? 'done' : ''}` }, h('span', { class: 'txt' }, c.text), c.done ? h('span', { class: 'good row', style: { gap: '6px' } }, ic('check'), `${c.xp} XP`) : h('span', { class: 'num' }, `${int(c.value)} / ${c.target}`), bar(c.value / c.target, c.done ? 'good' : ''));
const weekLeft = () => { const t = Date.parse(S.progress.week.endsAt) - Date.now(), d = Math.floor(t / 864e5); return d >= 1 ? `${plural(d, 'day')} left` : `${Math.max(1, Math.round(t / 36e5))} h left`; };
const weekBlock = () => block('This week', weekLeft(), S.progress.week.items.map(challengeRow), h('p', { class: 'faint small', style: { marginTop: '12px' } }, `${S.progress.week.items[0].xp} XP each, plus ${S.progress.week.sweep} for all three.`));

// One concrete thing to work on: the clearest gap between your losses and wins, or against your own lobbies.
const TIPS = { zero: 'You sit on empty more in the matches you lose. Pick up small pads on the way back instead of waiting for a big one.', commits: 'You and a teammate go for the same ball more often in losses. If someone is closer, hold and cover.', behind: 'You are ahead of the ball more in losses. Get back between it and your goal before challenging again.',
  kickFirst: 'Losing the first touch on kickoffs goes with losing matches. Try one consistent kickoff until it is automatic.', speed: 'You are slower in the matches you lose. Keep momentum with small pads and powerslides.', avgBoost: 'You carry less boost in losses. Leave the play a moment earlier to refill.', shooting: 'You need more shots per goal in losses. Wait for the open net rather than shooting early.', demoed: 'You get demolished more in losses. Glance behind after you clear.', supersonic: 'You reach top speed less in losses. Use boost to recover, not only to attack.' };
function focusBlock(list) {
  const won = list.filter(m => m.won === true), lost = list.filter(m => m.won === false);
  if (won.length < 4 || lost.length < 4) return block('Work on this', null, h('p', { class: 'muted', style: { padding: '16px 0' } }, 'Needs at least four wins and four losses in this selection.'));
  const gaps = Object.keys(TIPS).map(id => { const s = STAT[id], w = s.agg(won), l = s.agg(lost); return w == null || l == null || !w ? null : { s, w, l, gap: (s.low ? l - w : w - l) / Math.abs(w), id }; }).filter(g => g && g.gap > 0.02).sort((a, b) => b.gap - a.gap).slice(0, 3);
  if (!gaps.length) return block('Work on this', null, h('p', { class: 'muted', style: { padding: '16px 0' } }, 'Your wins and losses look alike in every habit we measure. Keep going.'));
  return block('Work on this', 'Biggest gaps between your wins and losses', h('p', { class: 'advice' }, TIPS[gaps[0].id]),
    gaps.map(({ s, w, l }) => h('div', { class: 'line', style: { gridTemplateColumns: '1fr 110px 110px' } }, s.label, h('span', {}, h('span', { class: 'faint small' }, 'Wins '), h('span', { class: 'num w' }, show(s, w))), h('span', {}, h('span', { class: 'faint small' }, 'Losses '), h('span', { class: 'num l' }, show(s, l))))));
}

PAGES.session = { render(root, id) {
  const s = S.progress.sessions.find(x => x.id === id); if (!s) return root.append(empty('Session not found', 'It may belong to another player.'));
  const list = s.ids.map(byId).filter(Boolean).reverse(), best = s.best && byId(s.best.matchId), up = s.deltas.filter(d => d.good), down = s.deltas.filter(d => !d.good), i = S.progress.sessions.indexOf(s), next = S.progress.sessions[i - 1], prev = S.progress.sessions[i + 1];
  const deltas = (title, rows, cls) => block(title, 'Compared with the 30 matches before', rows.length ? rows.slice(0, 5).map(d => h('div', { class: 'line', style: { gridTemplateColumns: '1fr 90px 110px' } }, d.label, h('span', { class: `num ${cls}` }, fix(d.now, d.digits, d.unit)), h('span', { class: 'faint small' }, `usually ${fix(d.usual, d.digits, d.unit)}`))) : h('p', { class: 'muted', style: { padding: '14px 0' } }, 'Nothing stands out.'));
  root.append(
    pageHead(day(s.start, true), `${clock(s.start)} to ${clock(s.end)}. ${sessionStory(s)}`, prev ? h('a', { class: 'link', href: `#/session/${prev.id}` }, 'Earlier') : null, next ? h('a', { class: 'link', href: `#/session/${next.id}` }, 'Later') : null),
    h('div', { class: 'kv' }, [['Won and lost', wl(s.wins, s.losses)], ['Rating', rate(s.rating)], ['Goals', s.goals], ['Assists', s.assists], ['Saves', s.saves], ['XP earned', int(s.xp)]].map(([k, v]) => h('div', {}, h('small', {}, k), h('span', { class: 'num' }, v)))),
    sessionPitch(s),
    h('div', { class: 'cols c2', style: { marginTop: '40px' } },
      best ? block('Best match', null, h('a', { class: 'line', href: `#/match/${best.id}`, style: { gridTemplateColumns: '80px 1fr 60px' } }, bug(best), h('span', { class: 'muted' }, `${modeName(best)}, ${best.me.goals} goals, ${best.me.assists} assists, ${best.me.saves} saves`), h('span', { class: `num ${rateClass(best.me.rating)}` }, rate(best.me.rating)))) : null,
      s.moment ? block('Best moment', null, h('button', { class: 'line', style: { gridTemplateColumns: '1fr auto auto' }, onclick: () => openMoment(s.moment.matchId, s.moment) }, h('span', {}, s.moment.label), starsEl(s.moment.stars), h('span', { class: 'muted' }, 'Watch'))) : null),
    h('div', { class: 'cols c2', style: { marginTop: '46px' } }, deltas('Went well', up, 'good'), deltas('Dropped', down, 'bad')),
    block('Matches', null, list.map(matchRow)));
} };
