'use strict';
// Teammates and rivals, player search, and the side-by-side comparison.
const winRate = s => (s.wins + s.losses ? s.wins / (s.wins + s.losses) : null);
PAGES.players = { render(root, tab = 'with') {
  const side = tab === 'against' ? 'against' : 'with', list = S.progress.people.filter(p => p[side].n >= 2).sort((a, b) => b[side].n - a[side].n), solid = list.filter(p => p[side].n >= 3 && winRate(p[side]) != null), by = f => solid.reduce((a, p) => (!a || f(p) > f(a) ? p : a), null);
  const good = by(p => winRate(p[side]) + p[side].n / 1e4), bad = by(p => -winRate(p[side]) + p[side].n / 1e4), call = (title, p) => (p ? h('div', {}, h('span', { class: 'muted' }, title), h('div', { class: 'num ell' }, p.name), h('span', { class: 'muted small' }, `${p[side].wins} won, ${p[side].losses} lost`)) : null);
  root.append(pageHead('Players', 'Everyone you met in at least two matches.', h('button', { class: 'btn', onclick: e => findPlayer(e.currentTarget) }, ic('search'), 'Find a player')), tabs([['with', 'Teammates', S.progress.people.filter(p => p.with.n >= 2).length], ['against', 'Rivals', S.progress.people.filter(p => p.against.n >= 2).length]], side, v => go('players', v)));
  if (!list.length) return root.append(empty(side === 'with' ? 'No regular teammates yet' : 'No rivals yet', 'Meet someone twice and they show up here.'));
  root.append(solid.length > 1 && good !== bad ? h('div', { class: 'callouts' }, side === 'with' ? [call('Best partner', good), call('Hardest to win with', bad)] : [call('You beat them most', good), call('Your nemesis', bad)], call(side === 'with' ? 'Most matches together' : 'Met most often', list[0])) : '',
    h('table', {}, h('thead', {}, h('tr', {}, h('th', {}, 'Player'), h('th', { class: 'lft', style: { width: '26%' } }, 'Win rate'), ['', 'Won and lost', side === 'with' ? 'As rivals' : 'As teammates', 'Last met', ''].map(t => h('th', {}, t)))),
      h('tbody', {}, list.slice(0, 200).map(p => { const s = p[side], o = p[side === 'with' ? 'against' : 'with'], r = winRate(s);
        return h('tr', {}, h('td', {}, h('button', { title: 'Open their stats from your shared matches', onclick: () => viewPlayer(p.id, p.name) }, p.name), h('span', { class: 'faint small' }, `  ${p.platform || ''}`)), h('td', {}, bar(r || 0, r >= 0.5 ? 'good' : 'bad')), h('td', { class: `num ${winClass(s.wins, s.wins + s.losses)}` }, r == null ? '—' : `${Math.round(100 * r)}%`), h('td', {}, wl(s.wins, s.losses)), h('td', { class: 'faint' }, o.n ? `${o.wins} – ${o.losses}` : '—'), h('td', { class: 'muted' }, day(p.last)), h('td', {}, h('button', { class: 'link small', onclick: () => { K.b = p.id; K.bName = p.name; go('compare'); } }, 'Compare'))); }))));
} };
let playerIndex = null;
const allPlayers = async () => (playerIndex ||= await api.players());
async function findPlayer(anchor, onpick = p => viewPlayer(p.id, p.name), lead = []) {
  const list = await guard(allPlayers); if (!list) return;
  const q = h('input', { type: 'search', placeholder: 'Name', 'aria-label': 'Player name', oninput: () => paint(), onkeydown: e => { if (e.key === 'Enter') rows.querySelector('.item')?.click(); } }), rows = h('div'); let p = null;
  const paint = () => { const t = q.value.trim().toLowerCase(), hits = [...(t ? [] : lead), ...list.filter(x => !t || (x.name || '').toLowerCase().includes(t) || x.id.toLowerCase() === t)].slice(0, 30);
    rows.replaceChildren(...(hits.length ? hits.map(x => h('button', { class: 'item', onclick: () => { p.close(); onpick(x); } }, h('span', { class: 'ell' }, x.name), h('small', {}, x.matches ? plural(x.matches, 'match', 'matches') : ''))) : [h('p', { class: 'muted', style: { padding: '10px' } }, 'Nobody by that name in your replays.')])); };
  paint(); p = popover(anchor, [q, rows]); if (p) { p.el.style.width = '330px'; p.place(); q.focus(); }
}

// ---------- Compare ----------
// Slot b is a player id, or null for the average of everyone else in your matches.
const K = { a: null, aName: '', b: null, bName: '' };
const CMP = [['Overall', ['rating', 'score']], ['Scoring', ['goals', 'assists', 'shots', 'shooting', 'goalSpeed']], ['Defence', ['saves', 'epicSave', 'clears']], ['Boost', ['bpm', 'avgBoost', 'zero', 'stolen']], ['Movement', ['speed', 'supersonic', 'air']], ['Positioning', ['behind', 'def', 'off', 'touches']], ['Rotation', ['first', 'third', 'commits']], ['Mechanics', ['aerialHits', 'demos', 'demoed']]];
const linesOf = cacheOf((kind, id) => (kind === 'lobby' ? api.lobby(id || undefined) : api.summaries(id || undefined).then(l => l.filter(m => m.me))), 8);
PAGES.compare = { render(root) {
  const a = K.a || S.who || S.me.id, aName = K.a ? K.aName : S.who ? S.whoName : S.me.name, swap = side => e => findPlayer(e.currentTarget, x => { if (side === 'a') { K.a = x.id; K.aName = x.name; } else { K.b = x.id; K.bName = x.name; } redraw(); }, side === 'b' ? [{ id: null, name: 'Everyone else in these matches' }] : S.who || K.a ? [{ id: S.me.id, name: S.me.name }] : []);
  root.append(pageHead('Compare', 'Two players side by side, from the matches in your library.', filterTools()), later(async () => {
    const [la, lb] = await Promise.all([linesOf('p', a), K.b ? linesOf('p', K.b) : linesOf('lobby', a)]), ra = filtered(la), many = list => (S.period.match(/^\d+$/) ? inMode(list, S.mode).filter(m => ra.some(x => x.id === m.id)) : filtered(list)), rb = K.b ? filtered(lb) : many(lb), wa = record(ra), wb = record(rb);
    const btn = (name, side) => h('button', { class: 'picker', onclick: swap(side) }, h('b', { class: 'ell' }, name), ic('chev')), under = (r, text) => h('p', { class: 'muted small', }, text || `${plural(r.n, 'match', 'matches')}, ${r.rate == null ? 'no result' : `${Math.round(100 * r.rate)}% won`}`);
    if (!ra.length || !rb.length) return [h('div', { class: 'cmp-head' }, h('div', {}, btn(aName, 'a')), h('span', { class: 'faint' }, 'against'), h('div', {}, btn(K.b ? K.bName : 'Everyone else', 'b'))), empty('Not enough matches', 'One side has no matches for this mode and period.')];
    let score = [0, 0];
    const rows = CMP.map(([g, ids]) => [g, ids.map(id => { const s = STAT[id], x = s.agg(ra), y = s.agg(rb); if (x == null || y == null) return null; const neutral = ['bpm', 'def', 'off', 'first', 'third'].includes(id), close = Math.abs(x - y) <= 0.02 * Math.max(Math.abs(x), Math.abs(y)), win = neutral || close ? null : (x > y) !== !!s.low ? 0 : 1; if (win != null) score[win]++;
      const top = Math.max(x || 0, y || 0) || 1; return h('div', { class: 'cmp', title: s.tip }, h('span', { class: `num ${win === 0 ? 'best' : ''}` }, show(s, x)), bar((x || 0) / top, `left ${win === 0 ? 'best' : ''}`), h('span', {}, s.label), bar((y || 0) / top, win === 1 ? 'best' : ''), h('span', { class: `num ${win === 1 ? 'best' : ''}` }, show(s, y))); }).filter(Boolean)]);
    return [h('div', { class: 'cmp-head' }, h('div', {}, btn(aName, 'a'), under(wa)), h('div', { class: 'num', style: { fontSize: '46px', fontWeight: 800, fontStyle: 'italic' } }, h('span', { class: score[0] >= score[1] ? '' : 'faint' }, score[0]), h('span', { class: 'faint' }, ' – '), h('span', { class: score[1] >= score[0] ? '' : 'faint' }, score[1])), h('div', {}, btn(K.b ? K.bName : 'Everyone else', 'b'), under(wb, K.b ? '' : `Average of the ${rb.length} other results in ${plural(ra.length, 'match', 'matches')}`))),
      rows.map(([g, r]) => (r.length ? block(g, null, r) : null)), h('p', { class: 'faint small', style: { marginTop: '24px' } }, 'The score counts stats where one side is clearly better. Style stats, such as time per third, never score.')];
  }));
} };
