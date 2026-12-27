'use strict';
// Appearance, player and replay folders, and clip recording.
const saveUi = async patch => { S.settings = await guard(() => api.setSettings({ ui: { ...S.settings.ui, ...patch } })) || S.settings; applyTheme(S.settings.ui); applyScale(); redraw(); };
const opt = (label, control, help) => h('label', { class: 'opt' }, h('span', {}, label, help ? h('small', {}, help) : null), control);
const optBox = (label, control, help) => h('div', { class: 'opt' }, h('span', {}, label, help ? h('small', {}, help) : null), control); // for groups of buttons
const toggle = (on, fn) => h('input', { type: 'checkbox', class: 'switch', role: 'switch', checked: on, onchange: e => fn(e.target.checked) });
const textBox = (value, fn, placeholder) => h('input', { type: 'text', value: value || '', placeholder: placeholder || '', spellcheck: 'false', onchange: e => fn(e.target.value.trim()) });
const setSection = (title, ...c) => h('section', { class: 'set' }, h('h2', {}, title), h('div', {}, c));

PAGES.settings = { early: true, render(root) {
  const ui = S.settings.ui || {}, base = THEMES.find(t => t.id === ui.look) || THEMES[0], clipHost = h('div', {}, spin());
  root.append(pageHead('Settings'),
    setSection('Appearance', h('div', { class: 'themes' }, THEMES.map(t => h('button', { class: 'theme', 'aria-pressed': String(t === base), style: { background: t.bg, color: t.fg }, onclick: () => saveUi({ look: t.id, accent: null }) }, svg('svg', { viewBox: '0 0 44 22', stroke: t.accent }, svg('path', { d: 'M2 16 8 6l6 10 6-10 2 3.330' }), svg('path', { d: 'm22 9.330 4 6.670 6-10 5 10 5-12', stroke: t.heat || t.accent })), t.name))),
      h('div', { style: { marginTop: '18px' } }, opt('Accent colour', h('div', { class: 'row' }, h('input', { type: 'color', value: ui.accent || base.accent, 'aria-label': 'Accent colour', onchange: e => saveUi({ accent: e.target.value }) }), ui.accent ? h('button', { class: 'link small', onclick: () => saveUi({ accent: null }) }, 'Use the theme colour') : null)),
        optBox('Interface size', seg([[0, 'Automatic'], [0.9, '90%'], [1, '100%'], [1.15, '115%'], [1.3, '130%']], ui.scale || 0, v => saveUi({ scale: v }), 'Interface size')))),
    setSection('Player and replays', ...librarySettings()),
    setSection('Clip recording', clipHost),
    setSection('Updates', h('div', { class: 'row', id: 'update-line', style: { padding: '12px 0' } }, updateLine()), h('p', { class: 'muted small' }, 'Octane Lab looks for updates by itself and installs them when you close it.')),
    h('p', { class: 'faint small' }, `Octane Lab ${S.env?.version || ''}. Your replays and stats stay on this PC. Not affiliated with Psyonix or Epic Games.`));
  clipSettings(clipHost);
} };
function librarySettings() {
  const st = S.settings, extra = st.replayDirs || [], put = async patch => { S.settings = await guard(() => api.setSettings(patch)) || S.settings; S.env = await api.env(); await refresh(); };
  const auto = (S.env?.replayDirs || []).filter(d => !extra.includes(d)), me = h('button', { class: 'picker', onclick: () => findPlayer(me, p => put({ meId: p.id })) }, h('b', { class: 'ell' }, S.me?.name || 'Choose'), ic('chev'));
  return [optBox('You are', me, st.meId ? h('button', { class: 'link small', onclick: () => put({ meId: null }) }, 'Pick automatically') : 'Found from the player in most of your replays.'),
    h('div', { style: { padding: '12px 0' } }, 'Replay folders', auto.map(f => h('div', { class: 'row small', style: { padding: '5px 0' } }, h('span', { class: 'muted ell grow' }, f), h('span', { class: 'faint' }, 'found automatically'))), extra.map(f => h('div', { class: 'row small', style: { padding: '5px 0' } }, h('span', { class: 'ell grow' }, f), h('button', { class: 'link', onclick: () => put({ replayDirs: extra.filter(x => x !== f) }) }, 'Stop reading'))),
      h('div', { style: { marginTop: '8px', display: 'grid' } }, textBox('', v => { if (v && !extra.includes(v)) put({ replayDirs: [...extra, v] }); }, 'Paste another folder and press Enter')))];
}
async function clipSettings(host) {
  const c = await api.clipStatus().catch(e => ({ error: errText(e) })), s = S.settings.clips || {}, capture = s.capture || 'window', put = async patch => { S.settings = await guard(() => api.setSettings({ clips: { ...S.settings.clips, ...patch } })) || S.settings; clipSettings(host); };
  const pick = (value, options, fn, label) => seg(options, value, fn, label), outputs = [['', 'The one Rocket League uses'], ...(c.playbackDevices || [])]; if (!outputs.some(o => o[0] === (s.muteOutput || ''))) outputs.push([s.muteOutput, 'Saved output, not connected']);
  host.replaceChildren(...[
    h('p', { class: 'muted' }, 'When you record, Rocket League starts offline with BakkesMod, plays the replay and saves each moment.'), c.error ? h('div', { class: 'note err' }, c.error) : checksView(c, () => clipSettings(host)),
    optBox('Capture', pick(capture, [['isolated', 'Hidden desktop'], ['window', 'Game window'], ['screen', 'Whole screen']], v => put({ capture: v }), 'Capture'), { isolated: 'Experimental. Runs out of sight. Close Rocket League and BakkesMod first.', window: 'Records only the game. Keep using your PC, but do not minimise it.', screen: 'Records everything on the monitor. Leave the PC alone meanwhile.' }[capture]),
    capture === 'screen' ? optBox('Monitor', pick(s.outputIdx ?? 0, [[0, '1'], [1, '2'], [2, '3'], [3, '4']], v => put({ outputIdx: v }), 'Monitor')) : optBox('Resolution', pick(s.resolution || '1920x1080', [['1280x720', '720p'], ['1600x900', '900p'], ['1920x1080', '1080p'], ['2560x1440', '1440p']], v => put({ resolution: v }), 'Resolution')),
    optBox('Frame rate', pick(s.fps ?? 60, [[30, '30'], [60, '60']], v => put({ fps: v }), 'Frame rate')),
    opt('Lead-in', h('input', { type: 'number', min: 0, max: 10, step: 0.5, value: s.preroll ?? 1, style: { width: '90px' }, onchange: e => put({ preroll: clamp(+e.target.value || 0, 0, 10) }) }), 'Extra seconds played before each clip so the camera settles.'),
    opt('Camera', textBox(s.camera, v => put({ camera: v }), 'Replay default'), c.cameraModes?.length ? `Available now: ${c.cameraModes.join(', ')}.` : 'A camera mode name from the replay viewer.'), opt('Names over cars', toggle(!!s.showNames, v => put({ showNames: v }))),
    opt('Record game sound', toggle(s.gameAudio !== false, v => put({ gameAudio: v })), 'Other apps on the same Windows output can be recorded too.'), s.gameAudio !== false ? opt('Silent for you', toggle(s.muteGame !== false, v => put({ muteGame: v })), 'Mutes the output during the job. The clip still has sound.') : null,
    s.gameAudio !== false && s.muteGame !== false ? opt('Output to mute', h('select', { onchange: e => put({ muteOutput: e.target.value }) }, outputs.map(([id, n]) => h('option', { value: id, selected: id === (s.muteOutput || '') }, n))), 'With a virtual mixer, pick the headset or speakers you listen on.') : null,
    capture === 'window' ? opt('Keep the game behind other windows', toggle(s.hideGame !== false, v => put({ hideGame: v }))) : null, capture === 'isolated' ? null : opt('Close Rocket League afterwards', toggle(s.closeGame !== false, v => put({ closeGame: v }))), opt('Keep the raw recording', toggle(!!s.keepRaw, v => put({ keepRaw: v }))),
    opt('Save clips to', textBox(s.outputDir, v => put({ outputDir: v }), c.outputDir)), opt('Rocket League folder', textBox(s.rlDir, v => put({ rlDir: v }), c.rlDir || 'Found automatically')), opt('BakkesMod folder', textBox(s.bakkesDir, v => put({ bakkesDir: v }), c.bakkesDir)), opt('BakkesMod.exe', textBox(s.bakkesExe, v => put({ bakkesExe: v }), c.bakkesExe)), opt('ffmpeg', textBox(s.ffmpegPath, v => put({ ffmpegPath: v }), c.ffmpeg || 'ffmpeg.exe')),
  ].filter(Boolean));
}
