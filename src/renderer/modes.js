'use strict';
// Results per game mode, in play-menu order, ranked and casual side by side.
PAGES.modes = { render(root) {
  const groups = [...MODES.map(m => m[0]), 'other', 'private'].map(key => [key, S.list.filter(m => modeKey(m) === key)]), played = groups.filter(g => g[1].length), missing = groups.filter(g => !g[1].length && MODES.some(m => m[0] === g[0]));
  root.append(pageHead('Modes', played.length ? `Results in ${plural(played.length, 'mode')}. Select one to open its stats.` : null));
  if (!played.length) return root.append(empty('No matches yet', 'Play or import a match and its mode shows up here.'));
  root.append(h('div', { class: 'modes' }, played.map(([key, list]) => modeCard(key, list))),
    missing.length ? h('p', { class: 'faint', style: { marginTop: '56px' } }, `Not played yet: ${missing.map(([k]) => modeInfo(k)[1]).join(', ')}.`) : '');
} };
function modeCard(key, list) {
  const [, name, vs] = modeInfo(key), r = record(list), open = mode => { S.mode = mode; S.period = 'all'; go('stats'); };
  const parts = key === 'private' || key === 'other' || key === 'tournament' ? [['All', key, list]] : [['Ranked', `${key}:ranked`, list.filter(isRanked)], ['Casual', `${key}:casual`, list.filter(m => !isRanked(m))]];
  return h('article', { class: 'mode' },
    h('button', { class: 'mode-top', style: { width: '100%' }, onclick: () => open(key) }, h('span', { class: 'vs' }, vs), h('span', {}, h('h2', {}, name), h('span', { class: 'muted small' }, `${plural(list.length, 'match', 'matches')}, last ${day(list[0].date)}`)),
      h('span', { class: `wr ${winClass(r.w, r.w + r.l)}` }, r.rate == null ? '—' : `${Math.round(100 * r.rate)}%`)),
    h('div', { style: { marginTop: '18px' } }, parts.map(([label, mode, ms]) => { const p = record(ms);
      return ms.length ? h('button', { class: 'split', onclick: () => open(parts.length > 1 && parts.every(x => x[2].length) ? mode : key) }, h('span', {}, label), bar(p.rate || 0, p.rate >= 0.5 ? 'good' : 'bad'), wl(p.w, p.l), h('span', { class: `num ${rateClass(p.rating)}`, style: { textAlign: 'right' }, title: 'Rating' }, rate(p.rating))) : h('div', { class: 'split faint' }, h('span', {}, label), h('span', {}, 'Not played')); })),
    h('div', { class: 'foot' }, ['goals', 'assists', 'saves', 'shooting', 'demos'].filter(id => STAT[id].agg(list) != null).map(id => h('span', {}, STAT[id].label, h('b', {}, show(STAT[id], STAT[id].agg(list)))))));
}
