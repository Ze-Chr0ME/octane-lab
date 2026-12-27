'use strict';
// Top bar and start-up.
function paintTop() {
  const p = S.progress?.level, here = route().name, current = here === 'match' || here === 'session' ? 'matches' : here;
  $('#nav').replaceChildren(...NAV.map(([id, label]) => h('a', { href: `#/${id}`, 'data-page': id, 'aria-current': id === current ? 'page' : null }, label, id === 'trophies' && freshIds.length && !S.who && here !== 'trophies' ? h('i', { class: 'dot-new', title: 'New trophies' }) : null)));
  $('#me').replaceChildren(gauge(p && !S.who ? p.level : '', p && !S.who ? p.into / p.need : 0), h('span', { class: 'ell' }, S.me?.name || 'Settings')); $('#me').title = p && !S.who ? `Level ${p.level}, ${int(p.need - p.into)} XP to the next` : '';
  const v = $('#viewing'); v.hidden = !S.who; if (S.who) v.replaceChildren(h('span', {}, 'Showing ', h('b', {}, S.whoName || 'another player'), ' from the matches in your library'), h('button', { class: 'link', onclick: () => viewPlayer(null) }, 'Back to you'));
}
let refreshing = null, again = false;
async function refresh() {
  if (refreshing) { again = true; return refreshing; }
  refreshing = (async () => { do { again = false; loadMatch.clear(); loadReplay.clear(); linesOf.clear(); playerIndex = null; H.items = null; await loadAll(); } while (again); })();
  try { await refreshing; } catch (e) { toast(errText(e), 'error'); } finally { refreshing = null; }
  paintTop();
  // Never pull the page away from a running 2D replay or a half-typed field.
  if (route().name !== 'match' && !/^(INPUT|SELECT)$/.test(document.activeElement?.tagName)) redraw();
  announce();
}
async function boot() {
  $('#find').append(ic('search')); $('#find').onclick = () => findPlayer($('#find'));
  $('#me').onclick = () => { const p = popover($('#me'), [['My overview', () => (S.who ? viewPlayer(null) : go('overview'))], ['Player card', () => playerCard()], ['Trophies and level', () => go('trophies')], ['Settings', () => go('settings')]].map(([l, f]) => h('button', { class: 'item', onclick: () => { p.close(); f(); } }, l)), { end: true }); };
  addEventListener('keydown', e => { if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'k') { e.preventDefault(); findPlayer($('#find')); } });
  setupGet(); setupUpdate(); [S.settings, S.env] = await Promise.all([api.getSettings(), api.env()]); applyTheme(S.settings.ui); applyScale(); paintTop(); render();
  let timer; const soon = () => { clearTimeout(timer); timer = setTimeout(refresh, 400); };
  api.onMatchAdded(soon); api.onScanProgress(p => { if (p.done >= p.total && !S.list?.length) soon(); });
  await Promise.all([loadClips(), refresh()]);
  if (['match', 'clips', 'overview'].includes(route().name)) redraw();
}
boot().catch(e => $('#main').replaceChildren(h('div', { class: 'page' }, empty('Octane Lab could not start', errText(e)))));
