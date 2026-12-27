'use strict';
// Highlights from every match, recording them as clips through Rocket League, the clip library and montages.
const H = { kind: 'all', stars: 0, sort: 'best', mode: 'all', unclipped: false, limit: 60, items: null, who: null, picked: new Set() };
const C = { kind: 'all', order: [] };
const hlKey = x => `${x.matchId}|${x.id}`;
const clipsOf = x => S.clips.filter(c => c.kind === 'clip' && c.matchId === x.matchId && c.highlightId === x.id);
async function loadClips() { S.clips = await guard(() => api.listClips()) || []; }

// Selectable highlight rows, used here and in a match. `picked` holds "match|highlight" keys.
function highlightRows(items, picked, { who, where, limit = Infinity } = {}) {
  const host = h('div'), dock = h('div', { class: 'dock' });
  const paintDock = () => {
    const list = items.filter(x => picked.has(hlKey(x))), secs = sumOf(list, x => x.end - x.start); dock.hidden = !list.length;
    dock.replaceChildren(h('b', { class: 'num', style: { fontSize: '22px' } }, list.length), h('span', { class: 'grow' }, `selected, about ${dur(secs)} of footage`), h('button', { class: 'link', onclick: () => { picked.clear(); for (const c of host.querySelectorAll('input')) c.checked = false; paintDock(); } }, 'Clear'), h('button', { class: 'btn primary', disabled: !!recording, onclick: () => confirmRecord(list, who, () => { picked.clear(); redraw(); }) }, ic('rec'), list.length === 1 ? 'Record clip' : `Record ${list.length} clips`));
  };
  host.append(...items.slice(0, limit).map(x => { const clips = clipsOf(x);
    return h('div', { class: 'hl' }, h('input', { type: 'checkbox', checked: picked.has(hlKey(x)), 'aria-label': `Select ${x.label}`, onchange: e => { e.target.checked ? picked.add(hlKey(x)) : picked.delete(hlKey(x)); paintDock(); } }), starsEl(x.stars),
      h('button', { class: 'name ell', title: x.also?.length ? `Also: ${x.also.join(', ')}` : 'Watch in the 2D replay', onclick: () => openMoment(x.matchId, x) }, x.label), h('span', { class: 'muted ell' }, x.mode || arena(x.map)), h('span', { class: 'faint ell' }, where(x)),
      h('div', { class: 'acts small' }, clips.length ? h('button', { class: 'link good', onclick: () => playClip(clips.at(-1)) }, 'Play clip') : null, h('button', { class: 'link', onclick: () => openMoment(x.matchId, x) }, '2D replay'), h('button', { class: 'link', title: 'Open this moment in Rocket League', onclick: () => watch(x.matchId, x.id) }, 'In game'))); }));
  paintDock(); return h('div', {}, host, dock);
}
PAGES.highlights = { render(root) {
  if (H.who !== S.who || !H.items) { H.who = S.who; H.picked.clear(); return root.append(pageHead('Highlights'), later(async () => { const who = S.who, items = await api.allHighlights(who || undefined); if (S.who !== who) return []; H.items = items.map(x => ({ ...x, match: byId(x.matchId) })).filter(x => x.match).map(x => ({ ...x, mode: modeName(x.match) })); if (route().name === 'highlights') redraw(); return []; })); }
  const pool = H.items.filter(x => (H.mode === 'all' || inMode([x.match], H.mode).length) && (!H.unclipped || !clipsOf(x).length) && x.stars >= H.stars), kinds = new Map(); for (const x of pool) kinds.set(x.label, (kinds.get(x.label) || 0) + 1);
  if (!kinds.has(H.kind)) H.kind = 'all';
  const list = pool.filter(x => H.kind === 'all' || x.label === H.kind).sort((a, b) => (H.sort === 'best' ? b.stars - a.stars : 0) || String(b.date).localeCompare(String(a.date)) || a.t - b.t), set = (k, v) => { H[k] = v; H.limit = 60; redraw(); };
  root.append(pageHead('Highlights', `${plural(list.length, 'moment')} worth keeping. Tick the ones you want as video clips.`, picker('Mode', modeOptions(), H.mode, v => set('mode', v)), picker('Rated', [[0, 'Any'], [2, '2 stars and up'], [3, '3 stars']], H.stars, v => set('stars', v)), picker('Order', [['best', 'Best first'], ['new', 'Newest first']], H.sort, v => set('sort', v))),
    h('div', { class: 'row wrap', style: { gap: '8px', marginBottom: '22px' } }, h('button', { class: 'chip', 'aria-pressed': String(H.kind === 'all'), onclick: () => set('kind', 'all') }, 'All'), [...kinds].sort((a, b) => b[1] - a[1]).map(([k, n]) => h('button', { class: 'chip', 'aria-pressed': String(H.kind === k), onclick: () => set('kind', k) }, k, h('i', {}, n))), h('button', { class: 'chip', 'aria-pressed': String(H.unclipped), onclick: () => set('unclipped', !H.unclipped) }, 'Not recorded yet')),
    list.length ? highlightRows(list, H.picked, { who: S.who || undefined, limit: H.limit, where: x => when(x.date) }) : empty('No highlights here', 'Try another mode or a lower rating.'),
    list.length > H.limit ? h('div', { class: 'actions', style: { justifyContent: 'center' } }, h('button', { class: 'btn', onclick: () => { H.limit += 120; redraw(); } }, `Show more, ${int(list.length - H.limit)} left`)) : '');
} };

// ---------- Recording ----------
let recording = null, recordDialog = null;
function checksOf(c) {
  const isolated = S.settings.clips?.capture === 'isolated', game = c.busy ? [false, 'Busy with another recording, montage or game start']
    : isolated && (c.rlRunning || c.bakkesRunning || c.pluginAlive) ? [false, 'Close Rocket League and BakkesMod first, both open on a hidden desktop'] : c.pluginAlive ? [true, c.inReplay ? 'Connected, a replay is open' : 'Connected']
    : c.rlRunning ? [false, 'Running with anti-cheat. Close it, it restarts in BakkesMod mode'] : !c.rlFound ? [false, 'Not found. Set its folder in Settings'] : [true, 'Starts by itself, offline and without anti-cheat'];
  return [['ffmpeg', !!c.ffmpeg, c.ffmpeg ? 'Found' : 'Not found. Set its path in Settings'],
    ['BakkesMod', !!c.pluginAlive || (!!c.bakkesFound && (!!c.bakkesExe || !!c.bakkesRunning)), c.pluginAlive ? 'Running' : !c.bakkesFound ? 'Not found. Install it, or set its folder in Settings' : c.bakkesExe || c.bakkesRunning ? 'Found' : 'BakkesMod.exe not found. Start it yourself, or set its path in Settings'],
    ['Plugin', !!c.pluginAlive || !!c.pluginBuilt, c.pluginAlive || c.pluginInstalled ? 'Installed in BakkesMod' : c.pluginBuilt ? 'Installs when you record' : 'Missing from this build'], ['Rocket League', ...game]];
}
const checksView = (c, again) => h('div', { style: { margin: '14px 0' } }, checksOf(c).map(([k, ok, v]) => h('div', { class: `check ${ok ? 'ok' : ''}` }, h('span', {}, k), h('span', { class: 'muted' }, v))),
  h('div', { class: 'row small', style: { marginTop: '8px' } }, h('button', { class: 'link', onclick: again }, 'Check again'), c.bakkesFound && c.pluginBuilt && !c.pluginInstalled ? h('button', { class: 'link', onclick: async () => { await guard(() => api.installPlugin(), 'Plugin installed in BakkesMod'); again(); } }, 'Install plugin now') : null));
async function confirmRecord(list, who, done) {
  const d = dialog([h('h1', {}, list.length === 1 ? 'Record this clip?' : `Record ${list.length} clips?`), spin()]), old = list.filter(x => clipsOf(x).length), fresh = list.filter(x => !old.includes(x)), secs = sumOf(list, x => x.end - x.start), mins = Math.max(1, Math.ceil((secs * 1.3 + list.length * 8 + 40) / 60)), mode = S.settings.clips?.capture || 'window';
  const start = async items => { d.close(); try { recording = { state: 'running', step: 'Starting', log: [] }; showRecording(); await api.record(items.map(x => ({ matchId: x.matchId, highlightId: x.id })), who ? { who } : {}); done?.(); } catch (e) { if (recording?.state === 'running') { Object.assign(recording, { state: 'error', error: errText(e) }); showRecording(); } } };
  const paint = async () => {
    const c = await api.clipStatus().catch(e => ({ error: errText(e) })), ready = checksOf(c).every(x => x[1]); if (!d.el.open) return;
    d.set(h('h1', {}, list.length === 1 ? 'Record this clip?' : `Record ${list.length} clips?`), h('p', {}, `Rocket League plays each moment at normal speed while it is recorded. This takes about ${plural(mins, 'minute')}.`), c.error ? h('div', { class: 'note err' }, c.error) : null, checksView(c, paint),
      old.length ? h('div', { class: 'note' }, `${old.length === list.length ? 'Already recorded' : `${old.length} of these ${old.length === 1 ? 'is' : 'are'} already recorded`}. Recording again makes duplicates.`) : null,
      h('p', {}, mode === 'isolated' ? 'The game opens on a hidden desktop and closes afterwards. You can keep using your PC.' : mode === 'screen' ? 'The whole screen is recorded. Keep Rocket League visible and leave the PC alone until it is done.' : 'Only the Rocket League window is recorded. Keep using your PC, but do not minimise the game.'), c.outputDir ? h('p', { class: 'small' }, `Clips go to ${c.outputDir}`) : null,
      actions(h('button', { class: 'btn', onclick: () => d.close() }, 'Cancel'), old.length && fresh.length ? h('button', { class: 'btn', disabled: !ready, onclick: () => start(fresh) }, fresh.length === 1 ? 'Only the new one' : `Only the ${fresh.length} new ones`) : null, h('button', { class: 'btn primary', disabled: !ready, onclick: () => start(list) }, ic('rec'), 'Start recording')));
  };
  await paint();
}
function showRecording() {
  const r = recording; if (!r) return; const over = r.state !== 'running', title = { done: 'Clips ready', error: 'Recording failed', cancelled: 'Recording cancelled' }[r.state] || 'Recording';
  if (!recordDialog) recordDialog = dialog([], { locked: true, onclose: () => { recordDialog = null; } });
  const close = () => { recording = null; recordDialog?.close(); redraw(); };
  recordDialog.set(h('h1', {}, title), h('p', {}, r.step || ''), h('div', { class: 'bar thick' }, h('i', { style: { width: `${Math.round(100 * (r.state === 'done' ? 1 : r.progress || 0.02))}%` } })), r.error ? h('div', { class: 'note err' }, r.error) : null, r.log.length ? h('div', { class: 'log' }, r.log.map(l => h('div', {}, l))) : null,
    actions(over ? [h('button', { class: 'btn', onclick: close }, 'Close'), r.state === 'done' ? h('button', { class: 'btn primary', onclick: () => { close(); go('clips'); } }, 'See clips') : null] : h('button', { class: 'btn danger', onclick: () => api.cancelRecord() }, 'Cancel')));
}
api.onRecord(u => {
  recording ||= { log: [] }; if (u.log) recording.log.push(u.log);
  for (const k of ['step', 'progress', 'state', 'error']) if (u[k] !== undefined) recording[k] = u[k];
  showRecording(); if (['done', 'error', 'cancelled'].includes(recording.state)) loadClips();
});

// ---------- Clip library ----------
const fileUrl = p => (!p || /^(file|data):/i.test(p) ? p : `file:///${String(p).replace(/\\/g, '/').split('/').map(encodeURIComponent).join('/').replace(/^([A-Za-z])%3A/, '$1:')}`);
PAGES.clips = { early: true, render(root) {
  const list = S.clips.filter(c => C.kind === 'all' || c.kind === C.kind).sort((a, b) => String(b.createdAt).localeCompare(String(a.createdAt))); C.order = C.order.filter(id => S.clips.some(c => c.id === id));
  root.append(pageHead('Clips', S.clips.length ? `${plural(list.length, 'video')}, ${dur(sumOf(list, c => c.duration))} in total. Select two or more to join them into a montage.` : null, seg([['all', 'All'], ['clip', 'Clips'], ['montage', 'Montages']], C.kind, v => { C.kind = v; redraw(); }, 'Show'), h('button', { class: 'btn', onclick: async () => { const c = await guard(() => api.clipStatus()); if (c?.outputDir) guard(() => api.openPath(c.outputDir)); } }, ic('folder'), 'Open folder')));
  if (!list.length) return root.append(empty(S.clips.length ? 'Nothing of this kind yet' : 'No clips yet', 'Tick moments in Highlights and record them. The videos end up here.', h('a', { class: 'btn', href: '#/highlights', style: { textDecoration: 'none', color: 'inherit' } }, 'Go to Highlights')));
  const days = new Map(); for (const c of list) { const k = c.createdAt ? day(c.createdAt, true) : 'Unknown date'; if (!days.has(k)) days.set(k, []); days.get(k).push(c); }
  root.append(...[...days].map(([k, cs]) => h('section', {}, h('div', { class: 'day' }, h('h2', {}, k), h('span', { class: 'faint small' }, plural(cs.length, 'video'))), h('div', { class: 'clips' }, cs.map(clipCard)))), C.order.length ? montageDock() : '');
} };
function clipCard(c) {
  const at = C.order.indexOf(c.id), pick = () => { at >= 0 ? C.order.splice(at, 1) : C.order.push(c.id); redraw(); };
  const thumb = h('button', { class: 'thumb', 'aria-label': `Play ${c.title}`, style: c.thumb ? { backgroundImage: `url("${fileUrl(c.thumb)}")` } : null, onclick: () => playClip(c), onmouseenter: () => { const v = h('video', { src: fileUrl(c.file), loop: true }); v.muted = true; thumb.prepend(v); v.play().catch(() => {}); }, onmouseleave: () => thumb.querySelector('video')?.remove() }, h('span', { class: 'dur' }, dur(c.duration)));
  return h('article', { class: `clip ${at >= 0 ? 'on' : ''}` }, thumb, at >= 0 ? h('span', { class: 'ord' }, at + 1) : null, h('div', { class: 'cap' }, c.kind === 'clip' ? h('input', { type: 'checkbox', checked: at >= 0, 'aria-label': `Add ${c.title} to a montage`, style: { marginRight: '8px' }, onchange: pick }) : null, h('div', { class: 'grow', style: { minWidth: 0 } }, h('div', { class: 'ell' }, c.title), h('div', { class: 'faint small ell' }, c.kind === 'montage' ? `Montage of ${c.parts?.length || 'several'} clips` : arena(c.map))),
    h('button', { class: 'icon-btn', title: 'Show in folder', 'aria-label': 'Show in folder', onclick: () => guard(() => api.reveal(c.file)) }, ic('folder')), h('button', { class: 'icon-btn', title: 'Delete', 'aria-label': 'Delete', onclick: () => deleteClip(c) }, ic('trash'))));
}
function playClip(c) { const d = dialog([h('video', { src: fileUrl(c.file), controls: true, autoplay: true }), h('div', { class: 'row', style: { marginTop: '16px' } }, h('h1', { class: 'grow ell', style: { margin: 0 } }, c.title), h('button', { class: 'btn', onclick: () => guard(() => api.reveal(c.file)) }, 'Show in folder'), h('button', { class: 'btn', onclick: () => d.close() }, 'Close'))], { wide: true }); }
function deleteClip(c) { const d = dialog([h('h1', {}, 'Delete this clip?'), h('p', {}, `${c.title} moves to the Recycle Bin.`), actions(h('button', { class: 'btn', autofocus: true, onclick: () => d.close() }, 'Keep'), h('button', { class: 'btn danger', onclick: async () => { d.close(); await guard(() => api.deleteClip(c.id), 'Moved to the Recycle Bin'); await loadClips(); redraw(); } }, 'Delete'))]); }
function montageDock() {
  const total = sumOf(C.order, id => S.clips.find(c => c.id === id)?.duration), name = h('input', { type: 'text', placeholder: 'Montage name', 'aria-label': 'Montage name' }), size = h('select', { 'aria-label': 'File size' }, [[0, 'Best quality'], [10, 'Up to 10 MB'], [25, 'Up to 25 MB'], [50, 'Up to 50 MB'], [100, 'Up to 100 MB']].map(([v, l]) => h('option', { value: v }, l)));
  return h('div', { class: 'dock' }, h('b', { class: 'num', style: { fontSize: '22px' } }, C.order.length), h('span', { class: 'grow' }, `selected, ${dur(total)}. Joined in the order you ticked them.`), h('button', { class: 'link', onclick: () => { C.order = []; redraw(); } }, 'Clear'), name, size, h('button', { class: 'btn primary', disabled: C.order.length < 2, onclick: () => makeMontage(name.value.trim(), +size.value) }, 'Create montage'));
}
async function makeMontage(name, mb) {
  const fill = h('i', { style: { width: '2%' } }), d = dialog([h('h1', {}, 'Building your montage'), h('p', {}, mb ? `Joining the clips and fitting them into ${mb} MB.` : 'Joining the clips.'), h('div', { class: 'bar thick' }, fill)], { locked: true }), off = api.onMontage(u => { if (u.progress !== undefined) fill.style.width = `${Math.max(2, 100 * u.progress)}%`; });
  try { const item = await api.montage([...C.order], name, { mb }); C.order = []; d.close(); await loadClips(); redraw(); playClip(item); } catch (e) { d.close(); toast(errText(e), 'error'); } finally { off(); }
}
