'use strict';
// Match list: one full-width row per match, grouped by session, with filters above.
const F = { q: '', result: 'all', modes: new Set(), period: 'all', rating: 'all', limit: 80 };
const matchRow = m => h('a', { class: `match ${m.won ? 'w-row' : m.won === false ? 'l-row' : ''}`, href: `#/match/${m.id}`, style: { color: 'inherit', textDecoration: 'none' } },
  bug(m),
  h('span', { class: 'ell' }, modeName(m), m.overtime ? h('span', { class: 'faint' }, '  overtime') : null), h('span', { class: 'ell muted' }, arena(m.map)),
  [m.me.goals, m.me.assists, m.me.saves].map(v => h('span', { class: `num ${v ? '' : 'faint'}` }, v)), h('span', { class: `num ${rateClass(m.me.rating)}` }, rate(m.me.rating)),
  m.bestStars ? starsEl(m.bestStars) : h('span'), h('span', { class: 'faint' }, clock(m.date)));
const matchHeads = () => h('div', { class: 'match match-heads', style: { borderBottom: 0 } }, ['Score', 'Mode', 'Arena', 'Goals', 'Assists', 'Saves', 'Rating', 'Best play', 'Time'].map(t => h('span', {}, t)));

// Mode tiles in the game's three groups. Several can be picked at once.
const modeGroup = m => (modeKey(m) === 'private' ? null : modeKey(m) === 'tournament' ? 'Tournaments' : isRanked(m) ? 'Competitive' : 'Casual');
const tileKey = m => `${modeGroup(m) || 'Private'}|${modeKey(m)}`;
function modeTiles(anchor, done) {
  const host = h('div', { class: 'mode-tiles' });
  const paint = () => host.replaceChildren(...['Casual', 'Competitive', 'Tournaments'].flatMap(g => {
    const counts = new Map(); for (const m of S.list) if (modeGroup(m) === g) counts.set(modeKey(m), (counts.get(modeKey(m)) || 0) + 1);
    const keys = [...MODES.map(x => x[0]), 'other'].filter(k => counts.has(k)); if (!keys.length) return [];
    return [h('h3', {}, g), h('div', { class: 'tiles' }, keys.map(k => { const id = `${g}|${k}`, [, name, vs] = modeInfo(k), on = F.modes.has(id);
      return h('button', { class: 'tile', 'aria-pressed': String(on), onclick: () => { on ? F.modes.delete(id) : F.modes.add(id); paint(); done(); } }, h('span', { class: 'num' }, vs), h('span', {}, name), h('small', {}, plural(counts.get(k), 'match', 'matches'))); }))];
  }), F.modes.size ? h('button', { class: 'btn', style: { marginTop: '14px' }, onclick: () => { F.modes.clear(); paint(); done(); } }, 'Show all modes') : '');
  paint(); popover(anchor, host);
}
function matchList() {
  const q = F.q.trim().toLowerCase();
  return inPeriod(S.list.filter(m => (F.result === 'all' || (F.result === 'w' ? m.won === true : m.won === false)) && (!F.modes.size || F.modes.has(tileKey(m))) &&
    (F.rating === 'all' || (F.rating === 'low' ? m.me.rating < 1 : m.me.rating >= +F.rating)) && (!q || `${arena(m.map)} ${modeName(m)} ${(m.feats?.people || []).map(p => p.name).join(' ')}`.toLowerCase().includes(q))), F.period);
}
PAGES.matches = { render(root) {
  const body = h('div'), sub = h('p', {}), tools = h('div', { class: 'row wrap', style: { marginBottom: '6px' } });
  const paintTools = () => {
    const label = !F.modes.size ? 'All modes' : F.modes.size === 1 ? (([g, k]) => `${modeInfo(k)[2]} ${modeInfo(k)[1]}, ${g.toLowerCase()}`)([...F.modes][0].split('|')) : `${F.modes.size} modes`;
    const modeBtn = h('button', { class: 'picker', 'aria-haspopup': 'dialog', onclick: () => modeTiles(modeBtn, () => { modeBtn.querySelector('b').textContent = F.modes.size ? plural(F.modes.size, 'mode') : 'All modes'; paint(); }) }, 'Mode', h('b', {}, label), ic('chev'));
    const pick = (l, opts, k) => picker(l, opts, F[k], v => { F[k] = v; paintTools(); paint(); });
    tools.replaceChildren(h('input', { type: 'search', placeholder: 'Search arena, mode or player', value: F.q, 'aria-label': 'Search matches', style: { width: '270px', marginRight: '8px' }, oninput: e => { F.q = e.target.value; paint(); } }),
      modeBtn, pick('Result', [['all', 'Any'], ['w', 'Wins'], ['l', 'Losses']], 'result'), pick('Period', PERIODS, 'period'), pick('Rating', [['all', 'Any'], ['1.5', '1.50 and above'], ['1', '1.00 and above'], ['low', 'Below 1.00']], 'rating'), h('span', { class: 'grow' }),
      S.who ? '' : h('button', { class: 'btn', onclick: importReplays }, 'Import replay'), S.who ? '' : h('button', { class: 'btn', onclick: () => guard(() => api.openReplayFolder()) }, 'Open replay folder'));
  };
  const paint = () => {
    const list = matchList(), r = record(list), groups = [], shown = list.slice(0, F.limit);
    sub.replaceChildren(plural(list.length, 'match', 'matches'), list.length ? `, ${r.w} won and ${r.l} lost` : '');
    for (const m of shown) { const s = sessionOf(m.id); if (groups.at(-1)?.s === s) groups.at(-1).list.push(m); else groups.push({ s, list: [m] }); }
    body.replaceChildren(...(list.length ? [...groups.map(({ s, list: ms }, i) => h('section', {}, h('div', { class: 'day' }, h('h2', {}, day(ms[0].date, true)), wl(ms.filter(m => m.won === true).length, ms.filter(m => m.won === false).length), h('span', { class: 'grow' }), h('a', { class: 'link small', href: `#/session/${s.id}` }, 'Session recap')), i ? '' : matchHeads(), ms.map(matchRow))),
      list.length > F.limit ? h('div', { class: 'actions', style: { justifyContent: 'center' } }, h('button', { class: 'btn', onclick: () => { F.limit += 120; paint(); } }, `Show more, ${int(list.length - F.limit)} left`)) : ''] : [empty(S.list.length ? 'No matches for these filters' : 'No matches yet', S.list.length ? 'Try a wider period or another mode.' : 'Use Get matches at the top, or save a replay in Rocket League.', S.list.length ? h('button', { class: 'btn', onclick: () => { Object.assign(F, { q: '', result: 'all', period: 'all', rating: 'all' }); F.modes.clear(); paintTools(); paint(); } }, 'Clear filters') : null)]));
  };
  paintTools(); paint();
  root.append(h('header', { class: 'page-head', style: { marginBottom: '20px' } }, h('div', { class: 'grow' }, h('h1', {}, 'Matches'), sub)), tools, body);
} };
async function importReplays() {
  const r = await guard(() => api.importReplay()); if (!r) return;
  if (r.added || r.skipped) toast([r.added ? `${plural(r.added, 'replay')} imported` : '', r.skipped ? `${r.skipped} already in your library` : ''].filter(Boolean).join(', '));
}
