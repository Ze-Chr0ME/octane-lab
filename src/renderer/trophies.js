'use strict';
// Trophies, level and weekly challenges, and the pop-up when something unlocks.
const T = { group: 'all', sort: 'group' };
// The emblem, in the manner of the game's ranks. Every tier keeps the parts of the one below and adds its own.
const EMBLEM = [
  [['hi', 'M32 2v58L9 35V11z'], ['lo', 'M32 2v58l23-25V11z'], ['core', 'M32 10 48 16.500v17L32 50 16 33.500v-17z']],
  [['hi', 'M6 20-1 14v14l7 10z'], ['lo', 'm58 20 7-6v14l-7 10z']],
  [['mid', 'M6 14-1 8-5 2v7l4 4 7 5z'], ['lo', 'm58 14 7-6 4-6v7l-4 4-7 5z']],
  [['hi', 'M32-1V-9l-6 5-3 5z'], ['lo', 'M32-1V-9l6 5 3 5z']],
  [['mid', 'M8 39 0 31l-6-4 3 8 9 9 12 5z'], ['lo', 'm56 39 8-8 6-4-3 8-9 9-12 5z']],
];
const emblem = tier => EMBLEM.slice(0, tier).flat(), TIER_IDS = ['copper', 'silver', 'gold', 'diamond', 'titanium'];
const badge = (t, tier, size) => h('span', { class: `badge ${tier ? `t-${tier}` : 'none'}`, style: size ? { width: `${size}px`, height: `${size}px` } : null },
  svg('svg', { viewBox: '-8 -10 80 80', 'aria-hidden': 'true' }, tier ? emblem(TIER_IDS.indexOf(tier) + 1).map(([cls, d]) => svg('path', { class: cls, d })) : [svg('path', { class: 'plate', d: 'M32 2 55 11v24L32 60 9 35V11z' })]), ic(t.icon));
const tierOf = t => S.progress.tiers[t.tier - 1];
const remaining = t => (t.next == null ? 'Complete' : `${fix(t.value, t.digits)} of ${fix(t.next)}${t.unit ? ` ${t.unit}` : ''}`);
PAGES.trophies = { render(root, tab = 'all') {
  const p = S.progress, tally = p.tiers.map((x, i) => [x, p.trophies.filter(t => t.tier === i + 1).length]), done = p.trophies.reduce((s, t) => s + t.tier, 0);
  root.append(h('header', { class: 'page-head', style: { alignItems: 'center' } }, h('div', { class: 'level grow' }, gauge(p.level.level, p.level.into / p.level.need, { big: true, label: 'Level' }), h('div', { style: { minWidth: 0 } }, h('h1', { class: 'ell name' }, S.who ? S.whoName : S.me.name || 'You'), h('p', {}, `${int(p.level.need - p.level.into)} XP to level ${p.level.level + 1}`))),
    h('div', { class: 'tally' }, tally.map(([x, n]) => h('div', { title: x.name }, badge({ icon: 'cup' }, x.id), h('span', { class: 'num' }, n), h('span', { class: 'faint small' }, x.name))))),
  tabs([['all', 'Trophies', `${done} of ${p.trophies.length * p.tiers.length}`], ['challenges', 'Challenges', p.week.done ? `${p.week.done} of 3` : 0], ['xp', 'How XP works']], tab, v => go('trophies', v)), tab === 'challenges' ? challengesTab() : tab === 'xp' ? xpTab() : trophiesTab());
  if (tab === 'all' && !S.who) seeTrophies();
} };
function trophiesTab() {
  const all = S.progress.trophies, groups = [...new Set(all.map(t => t.group))], fresh = new Set(freshIds);
  const list = T.group === 'all' ? all : all.filter(t => t.group === T.group), sections = T.sort === 'group' ? groups.map(g => [g, list.filter(t => t.group === g)]).filter(g => g[1].length)
    : [[T.sort === 'near' ? 'Closest to the next tier' : 'Highest tier first', [...list].sort(T.sort === 'near' ? (a, b) => nearest().indexOf(a) - nearest().indexOf(b) || b.tier - a.tier : (a, b) => b.tier - a.tier || b.xp - a.xp)]];
  if (T.sort === 'near') sections[0][1] = [...sections[0][1].filter(t => t.next != null), ...sections[0][1].filter(t => t.next == null)];
  return h('div', {}, h('div', { class: 'row wrap' }, ['all', ...groups].map(g => h('button', { class: 'chip', 'aria-pressed': String(T.group === g), onclick: () => { T.group = g; redraw(); } }, g === 'all' ? 'All' : g)), h('span', { class: 'grow' }), picker('Order', [['group', 'By category'], ['near', 'Closest first'], ['tier', 'Highest tier first']], T.sort, v => { T.sort = v; redraw(); })),
    sections.map(([g, ts]) => block(g, `${ts.filter(t => t.tier).length} of ${ts.length} started`, h('div', { class: 'trophies' }, ts.map(t => trophyRow(t, fresh.has(t.id)))))));
}
function trophyRow(t, fresh) {
  const tier = tierOf(t);
  return h('button', { class: `trophy ${tier ? `t-${tier.id}` : ''}`, onclick: () => trophyDialog(t) }, badge(t, tier?.id), h('div', { class: 'body' }, h('h3', {}, t.name, fresh ? h('span', { class: 'acc', style: { fontWeight: 400 } }, '  new') : null), h('div', { class: 'muted small' }, t.desc), bar(t.next == null ? 1 : (t.value - t.from) / (t.next - t.from)), h('div', { class: 'tier-line' }, h('span', { class: 'tier-name' }, tier?.name || 'Not started'), h('span', {}, remaining(t)))));
}
function trophyDialog(t) {
  const tier = tierOf(t);
  const d = dialog([h('div', { class: 'row', style: { gap: '20px', marginBottom: '18px' } }, badge(t, tier?.id, 84), h('div', {}, h('h1', { style: { marginBottom: '4px' } }, t.name), h('span', { class: 'muted' }, t.desc))),
    h('div', { class: 'ladder' }, S.progress.tiers.map((x, i) => { const u = t.unlocked[i];
      return h('div', { class: `t-${x.id}` }, badge(t, u ? x.id : null), h('span', { class: u ? 'tier-name' : 'faint', style: { width: '80px' } }, x.name), h('span', { class: 'num grow' }, `${int(t.tiers[i])} ${t.unit}`),
        u ? h('span', { class: 'muted small' }, u.matchId ? h('a', { class: 'link', href: `#/match/${u.matchId}`, onclick: () => d.close() }, day(u.date)) : day(u.date)) : i === t.tier ? h('span', { class: 'muted small' }, `${fix(t.tiers[i] - t.value, t.digits)} to go`) : null, h('span', { class: 'faint small nowrap' }, `${int(x.xp)} XP`)); })),
    actions(h('button', { class: 'btn', onclick: () => d.close() }, 'Close'))]);
}
function challengesTab() {
  const { week, pastWeeks } = S.progress, name = key => { const a = new Date(`${key}T12:00`), b = new Date(a); b.setDate(b.getDate() + 6); return `${day(a)} to ${day(b)}`; };
  return h('div', { class: 'cols c2' }, block('This week', weekLeft(), week.items.map(challengeRow), h('p', { class: 'muted small', style: { marginTop: '14px' } }, `Each is worth ${week.items[0].xp} XP. Finish all three for ${week.sweep} more. New ones every Monday.`)),
    block('Earlier weeks', 'Weeks you played', pastWeeks.length ? pastWeeks.map(w => h('div', { class: 'line', style: { gridTemplateColumns: '1fr 60px 80px' }, title: w.items.map(i => `${i.done ? 'Done' : 'Missed'}: ${i.text}`).join('\n') }, h('div', {}, name(w.key), h('div', { class: 'faint small' }, w.items.filter(i => i.done).map(i => i.text).join(', ') || 'None completed')), h('span', { class: `num ${w.done === 3 ? 'good' : ''}` }, `${w.done} / 3`), h('span', { class: 'muted', style: { textAlign: 'right' } }, `${int(w.xp)} XP`))) : h('p', { class: 'muted', style: { padding: '14px 0' } }, 'Nothing here yet.')));
}
function xpTab() {
  const { rules: r, earned: e, tiers } = S.progress, line = (k, v) => h('div', { class: 'line', style: { gridTemplateColumns: '1fr auto' } }, k, h('span', { class: 'num' }, v));
  return h('div', { class: 'cols c2' }, block('What gives XP', null, line('Play a match', r.match), line('Win it', `+${r.win}`), line('Be MVP', `+${r.mvp}`), line('Every 100 points of score', `+${100 * r.perScore}`), line('Weekly challenge', r.challenge), line('All three in a week', `+${r.sweep}`), tiers.map(t => line(`${t.name} trophy`, int(t.xp)))),
    block('Where yours came from', null, line('Matches', int(e.matches)), line('Trophies', int(e.trophies)), line('Challenges', int(e.challenges)), h('p', { class: 'muted small', style: { marginTop: '14px' } }, 'Counted from every online replay in your library, including old ones. Private and offline matches give nothing.')));
}

// ---------- Unlock pop-up ----------
// settings.ui.trophySeen holds the tier already announced per trophy. The first run announces everything at once.
let freshIds = [], queue = [], showing = false;
function seeTrophies() { document.querySelector('#nav .dot-new')?.remove(); }
async function announce() {
  if (S.who || !S.progress) return;
  const seen = S.settings.ui?.trophySeen, now = Object.fromEntries(S.progress.trophies.map(t => [t.id, t.tier])), doneWeek = S.progress.week.items.filter(i => i.done).map(i => `${S.progress.week.key}|${i.id}`), seenWeek = S.settings.ui?.challengeSeen || [];
  const news = seen ? S.progress.trophies.filter(t => t.tier > (seen[t.id] || 0)) : [], total = Object.values(now).reduce((a, b) => a + b, 0);
  const newWeek = seen ? S.progress.week.items.filter(i => i.done && !seenWeek.includes(`${S.progress.week.key}|${i.id}`)) : [];
  // Keep the highest tier announced, so removing replays and adding them back does not repeat pop-ups.
  if (!seen || news.length || newWeek.length) S.settings = await guard(() => api.setSettings({ ui: { ...S.settings.ui, trophySeen: Object.fromEntries(Object.entries(now).map(([k, v]) => [k, Math.max(v, seen?.[k] || 0)])), challengeSeen: doneWeek } })) || S.settings;
  if (!seen && total) queue.push({ icon: 'cup', tier: 'gold', top: 'Your trophies are here', title: `${total} unlocked from your history`, sub: `You start at level ${S.progress.level.level}` });
  if (news.length > 5) queue.push({ icon: 'cup', tier: 'gold', top: 'Trophies unlocked', title: `${news.length} new trophies`, sub: 'See them in Trophies' });
  else for (const t of news) queue.push({ icon: t.icon, group: t.group, tier: tierOf(t).id, top: `${tierOf(t).name} trophy unlocked`, title: t.name, sub: `${t.desc}: ${int(t.tiers[t.tier - 1])}${t.unit ? ` ${t.unit}` : ''}`, open: t });
  for (const c of newWeek) queue.push({ icon: 'check', tier: 'silver', top: 'Challenge complete', title: c.text, sub: `+${c.xp} XP`, to: 'challenges' });
  freshIds.push(...news.map(t => t.id)); if (news.length && route().name !== 'trophies') paintTop();
  pump();
}
function pump() {
  const host = $('#unlock'); if (showing || !queue.length) return;
  if (document.querySelector('dialog[open]')) return void setTimeout(pump, 1500); // a modal would hide it
  const n = queue.shift(); showing = true;
  const card = h('div', { class: `unlock t-${n.tier}`, onclick: () => { finish(); if (n.open) { go('trophies'); trophyDialog(n.open); } else go(...(n.to ? ['trophies', n.to] : ['trophies'])); }, onanimationend: e => { if (e.animationName === 'unlock') finish(); } }, badge(n, n.tier, 58), h('div', {}, h('small', {}, n.top), h('b', {}, n.title), h('small', {}, n.sub)));
  let over = false; function finish() { if (over) return; over = true; host.hidePopover(); host.replaceChildren(); showing = false; setTimeout(pump, 350); }
  host.replaceChildren(card); host.showPopover(); document.ariaNotify?.(`${n.top}. ${n.title}. ${n.sub}`);
}
