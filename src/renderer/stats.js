'use strict';
// Stats: every number in sections, plus personal records and play patterns.
let openStat = null;
PAGES.stats = { render(root, tab = 'all') {
  const views = { all: statsTab, records: recordsTab, patterns: patternsTab };
  root.append(pageHead('Stats', tab === 'all' ? `Per match, over ${plural(filtered().length, 'match', 'matches')}. Select a row for the full history.` : tab === 'records' ? 'The best single matches, private and offline ones left out.' : 'When matches are won, and when it is time to stop.', tab === 'all' ? filterTools() : null),
    tabs([['all', 'All stats'], ['records', 'Records'], ['patterns', 'Play patterns']], tab, v => go('stats', v)), (views[tab] || statsTab)());
} };
function statsTab() {
  const list = filtered(), won = list.filter(m => m.won === true), lost = list.filter(m => m.won === false);
  if (!list.length) return empty('No matches here', 'Pick another mode or a longer period.');
  const anchor = g => `sec-${g.toLowerCase()}`;
  return h('div', { class: 'stats-wrap' },
    h('nav', { class: 'side', 'aria-label': 'Sections' }, STATS.map(([g]) => h('a', { href: '#', onclick: e => { e.preventDefault(); document.getElementById(anchor(g)).scrollIntoView({ behavior: 'smooth' }); } }, g))),
    h('div', {}, STATS.map(([g, stats], gi) => h('section', { id: anchor(g), style: { marginTop: gi ? '46px' : 0 } }, h('table', { class: 'stat-table', style: { tableLayout: 'fixed' } },
      h('thead', {}, h('tr', {}, h('th', { style: { width: '27%' } }, h('h2', { style: { color: 'var(--fg)' } }, g)), ['Average', 'Total', 'Best match', 'In wins', 'In losses', 'Trend'].map(t => h('th', {}, t)))),
      h('tbody', {}, stats.flatMap(s => statRow(s, list, won, lost))))))));
}
function statRow(s, list, won, lost) {
  const avg = s.agg(list); if (avg == null) return [];
  let best = null; for (const m of list) { const v = s.v(m); if (v != null && Number.isFinite(v) && (!best || (s.low ? v < best.v : v > best.v))) best = { v, m }; }
  const w = s.agg(won), l = s.agg(lost), better = w == null || l == null || w === l ? 0 : (w > l) !== !!s.low ? 1 : -1, open = openStat === s.id, toggle = () => { openStat = open ? null : s.id; redraw(); };
  // "Best" only means something for counts and for a few rates; for shares of time it would just be the most extreme match.
  const meaningful = s.total || ['rating', 'shooting', 'goalSpeed', 'speed', 'supersonic', 'kd'].includes(s.id);
  return [h('tr', { class: `click ${open ? 'open' : ''}`, onclick: toggle },
    h('td', { title: s.tip }, h('button', { 'aria-expanded': String(open) }, s.label)), h('td', { class: 'num' }, show(s, avg)), h('td', { class: 'muted' }, s.total ? int(s.total(list)) + (s.u || '') : ''),
    h('td', {}, best && meaningful && best.v ? h('a', { class: 'link', href: `#/match/${best.m.id}`, title: `${modeName(best.m)}, ${when(best.m.date)}`, onclick: e => e.stopPropagation() }, fix(best.v, s.total ? (s.id === 'distance' ? 1 : 0) : s.d, s.u || '')) : ''),
    h('td', { class: better > 0 ? 'good' : '' }, show(s, w)), h('td', { class: better < 0 ? 'good' : '' }, show(s, l)), h('td', {}, spark(trend(list, s)))),
  open ? h('tr', {}, h('td', { colspan: 7, class: 'chart-cell' }, formChart(list.slice(0, 120), s, { base: avg }), h('p', { class: 'faint small', style: { textAlign: 'left' } }, s.tip ? `${s.tip} ` : '', 'The dashed line is your average. Filled points are wins.'))) : null].filter(Boolean);
}
function recordsTab() {
  const r = S.progress.records; if (!r.length) return empty('No records yet', 'Play an online match to set your first one.');
  return h('div', { class: 'records' }, r.map(x => h('button', { class: 'record', onclick: () => go('match', x.matchId) }, h('span', { class: 'muted' }, x.label), h('div', { class: 'num' }, x.unit === 'time' ? dur(x.value) : fix(x.value, x.digits), x.unit && x.unit !== 'time' ? h('small', {}, x.unit) : null), h('span', { class: 'faint small' }, day(x.date)))));
}
// Bars show win rate; buckets under 3 matches stay grey and never count as best or worst.
function winBars(rows, label) {
  const enough = rows.filter(r => r.played >= 3), top = enough.length > 1 ? Math.max(...enough.map(r => r.wins / r.played)) : -1;
  return h('div', { class: 'bars', role: 'img', 'aria-label': `${label}: ${rows.filter(r => r.played).map(r => `${r.label} ${pct(r.wins, r.played)}% of ${r.played}`).join(', ')}` }, rows.map(r => { const share = r.played ? r.wins / r.played : 0;
    return h('div', { class: r.played < 3 ? 'none' : '', title: r.played ? `${r.label}: ${pct(r.wins, r.played)}% won, ${plural(r.played, 'match', 'matches')}, rating ${rate(r.rating)}` : `${r.label}: no matches` }, h('div', { class: 'stack', style: { '--h': `${share * 86}%` } }, r.played >= 3 ? h('span', {}, `${pct(r.wins, r.played)}%`) : null, h('i', { class: r.played >= 3 && share === top ? 'hi' : '', style: { height: `${share * 86}%`, visibility: r.played ? 'visible' : 'hidden' } })), h('span', {}, r.label)); }));
}
function patternsTab() {
  const p = S.progress.patterns, all = record(S.list), rateOf = b => b.wins / b.played, solid = l => l.filter(b => b.played >= 5), pickBest = l => solid(l).reduce((a, b) => (!a || rateOf(b) > rateOf(a) ? b : a), null);
  const [win, loss, tilt] = p.after, hour = pickBest(p.hours), long = p.nth.slice(5), lateN = sumOf(long, b => b.played), late = lateN >= 5 ? sumOf(long, b => b.wins) / lateN : null;
  const call = (title, value, text) => h('div', {}, h('span', { class: 'muted' }, title), h('div', { class: 'num' }, value), h('p', { class: 'muted small' }, text));
  const usual = `${pct(all.w, all.w + all.l)}% is your usual.`;
  const hours = p.hours.map((b, i) => ({ ...b, label: String(i) })), first = hours.findIndex(b => b.played), last = hours.findLastIndex(b => b.played);
  return h('div', {}, h('div', { class: 'callouts' },
    hour ? call('Best hour', hour.label, `${pct(hour.wins, hour.played)}% won over ${hour.played} matches. ${usual}`) : null,
    tilt.played >= 5 ? call('After two losses in a row', `${pct(tilt.wins, tilt.played)}%`, rateOf(tilt) < all.rate - 0.05 ? `You win less than usual here. Take a break. ${usual}` : `You recover well. ${usual}`) : loss.played >= 5 ? call('After a loss', `${pct(loss.wins, loss.played)}%`, usual) : null,
    late != null ? call('From match 6 on', `${Math.round(100 * late)}%`, late < all.rate - 0.05 ? `Long sessions cost you. ${usual}` : `Long sessions do not hurt you. ${usual}`) : null),
  h('div', { class: 'cols c2' }, block('Hour of the day', 'Win rate', winBars(first < 0 ? [] : hours.slice(first, last + 1), 'Win rate by hour')), block('Day of the week', 'Win rate', winBars(p.weekdays, 'Win rate by weekday')),
    block('Match number in a session', 'Win rate', winBars(p.nth, 'Win rate by match number')), block('After the previous result', 'Same session', winBars([win, loss, tilt], 'Win rate after a result'))),
  h('p', { class: 'faint small', style: { marginTop: '26px' } }, 'Dark bars have fewer than three matches. A session ends after a 45-minute break.'));
}
