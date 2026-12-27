'use strict';
// "Get matches": saves the replays in Rocket League's Match History. The button shows progress on every page and its
// panel lists each step, the replay count and the result.
const STEPS = [['prepare', 'Get ready'], ['start', 'Start Rocket League out of sight'], ['read', 'Read your Match History'], ['save', 'Save replays'], ['clean', 'Close the game and tidy up']];
const D = { state: 'idle', step: 0, reached: 0, text: '', done: 0, total: 0, result: null, error: '', since: 0, pop: null };
const stepOf = text => (/Saving replays/i.test(text) ? 3 : /Reading Match History/i.test(text) ? 2 : /Starting|Waiting/i.test(text) ? 1 : /Restoring|Closing the/i.test(text) ? 4 : 0);
function historyUpdate(u) {
  if (u.state === 'running') {
    if (D.state !== 'running') return;
    const step = stepOf(u.step || ''); if (step < 4) D.reached = Math.max(D.reached, step);
    D.step = Math.max(D.step, step); D.text = u.step || '';
    const n = /\((\d+)\/(\d+)\)/.exec(D.text); if (n) { D.done = +n[1]; D.total = +n[2]; }
  } else if (u.state === 'done') Object.assign(D, { state: 'done', result: { saved: u.saved || 0, skipped: u.skipped || 0, failed: u.failed || 0 } });
  else if (u.state === 'cancelled') Object.assign(D, { state: 'idle' });
  else if (u.state === 'error') Object.assign(D, { state: 'error', step: u.cleanup ? 4 : D.reached, error: errText(u.error || u.step || 'It did not finish') }); // tidying up runs after a failure too: mark the step that failed
  paintGet();
}
async function startGet() {
  Object.assign(D, { state: 'running', step: 0, reached: 0, text: '', done: 0, total: 0, result: null, error: '', since: Date.now() }); paintGet();
  try { await api.scanHistory(); } catch (e) { if (D.state === 'running') Object.assign(D, { state: 'error', error: errText(e) }); }
  if (D.state === 'done' && !D.pop) toast(D.result.saved ? `${plural(D.result.saved, 'new match', 'new matches')} saved` : 'You already have every match'); // the panel shows it when open
  if (D.state === 'error' && !D.pop) toast(D.error, 'error');
  paintGet();
}
// Share of the whole job: the start takes longest, saving moves with the replay count.
const jobShare = () => [0.04, 0.14, 0.5, 0.6 + 0.32 * (D.total ? D.done / D.total : 0), 0.95][D.step];
function paintGet() {
  const btn = $('#get'), run = D.state === 'running', label = run ? (D.step === 3 && D.total ? `Saving ${D.done} of ${D.total}` : ['Getting ready', 'Starting game', 'Reading history', 'Saving', 'Finishing'][D.step]) : D.state === 'done' ? (D.result.saved ? `${D.result.saved} new` : 'Up to date') : D.state === 'error' ? 'Did not finish' : 'Get matches';
  btn.className = `get ${D.state === 'idle' ? '' : D.state}`; btn.title = run ? 'Show progress' : 'Download your latest matches from Rocket League';
  btn.replaceChildren(...[run ? h('span', { class: 'fill', style: { width: `${100 * jobShare()}%` } }) : null, run ? h('span', { class: 'spin' }) : ic(D.state === 'done' ? 'check' : D.state === 'error' ? 'warn' : 'down'), h('span', {}, label)].filter(Boolean));
  if (D.pop) D.pop.el.replaceChildren(...panel());
}
function panel() {
  const run = D.state === 'running', list = h('ol', { class: 'steps' }, STEPS.map(([, label], i) => { const st = D.state === 'done' || i < D.step ? 'ok' : i === D.step ? (D.state === 'error' ? 'fail' : 'now') : '';
    return h('li', { class: st, 'aria-current': st === 'now' ? 'step' : null }, h('span', { class: 'mark' }, st === 'ok' ? ic('check') : st === 'fail' ? ic('x') : st === 'now' ? h('span', { class: 'spin' }) : null), h('span', {}, label), i === 3 && D.total ? h('span', { class: 'num' }, `${D.done} / ${D.total}`) : null); }));
  if (run) return [h('h2', {}, 'Getting your matches'), h('p', { class: 'muted small' }, 'Keep using your PC. This can take a few minutes.'), list, bar(jobShare(), 'thick'), h('button', { class: 'btn', onclick: e => { e.currentTarget.disabled = true; e.currentTarget.textContent = 'Stopping'; guard(() => api.cancelHistory()); } }, 'Cancel')].flat();
  if (D.state === 'done') { const r = D.result; return [h('h2', {}, r.saved ? 'New matches saved' : 'You already have every match'), h('div', { class: 'got' }, [[r.saved, 'new', 'good'], [r.skipped, 'already saved', ''], [r.failed, 'failed', 'bad']].filter(x => x[0] || x[1] === 'new').map(([n, l, c]) => h('div', {}, h('div', { class: `num ${n ? c : 'faint'}` }, n), h('span', { class: 'muted small' }, l)))), h('p', { class: 'muted small' }, r.saved ? 'They appear in Matches as soon as they are read.' : 'Match History keeps your last 20 online matches.'), r.saved ? h('button', { class: 'btn primary', onclick: () => { reset(); go('matches'); } }, 'See matches') : h('button', { class: 'btn', onclick: startGet }, 'Check again')]; }
  if (D.state === 'error') return [h('h2', {}, 'It did not finish'), list, h('div', { class: 'note err' }, D.error), h('button', { class: 'btn primary', onclick: startGet }, 'Try again')];
  return [h('h2', {}, 'Get your latest matches'), h('p', { class: 'muted' }, 'Saves up to 20 online matches from your Match History. Rocket League opens on a hidden desktop and closes by itself.'), h('p', { class: 'muted small', style: { marginTop: '10px' } }, 'Close Rocket League and BakkesMod first. Epic Games restarts if it is open.'), h('button', { class: 'btn primary', onclick: startGet }, ic('down'), 'Start')];
}
const reset = () => { D.pop?.close(); if (D.state !== 'running') D.state = 'idle'; paintGet(); };
function setupGet() {
  $('#get').onclick = () => { const p = popover($('#get'), panel(), { cls: 'get-pop', end: true, onclose: () => { D.pop = null; if (D.state === 'done' || D.state === 'error') { D.state = 'idle'; paintGet(); } } }); if (p) D.pop = p; };
  api.onHistory(historyUpdate); paintGet();
}
