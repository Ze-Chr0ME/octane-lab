'use strict';
// Shared building blocks: DOM helper, icons, formatting, overlays, themes and the hash router.
const api = window.rlAPI;
const $ = sel => document.querySelector(sel);
const LOCALE = 'en-GB'; // the interface is English, whatever the Windows region is
function h(tag, attrs, ...children) {
  const el = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs || {})) {
    if (v == null || v === false) continue;
    if (k === 'class') el.className = v;
    else if (k === 'style' && typeof v === 'object') for (const [p, x] of Object.entries(v)) p.startsWith('--') ? el.style.setProperty(p, x) : (el.style[p] = x);
    else if (k.startsWith('on')) el.addEventListener(k.slice(2), v);
    else if (k === 'value' || k === 'checked') el[k] = v;
    else el.setAttribute(k, v === true ? '' : v);
  }
  el.append(...children.flat(Infinity).filter(c => c != null && c !== false).map(c => (c.nodeType ? c : String(c))));
  return el;
}
const svg = (tag, attrs, ...children) => {
  const el = document.createElementNS('http://www.w3.org/2000/svg', tag);
  for (const [k, v] of Object.entries(attrs || {})) if (v != null) k.startsWith('on') ? el.addEventListener(k.slice(2), v) : el.setAttribute(k, v);
  el.append(...children.flat().filter(Boolean)); return el;
};
const ICONS = {
  down: 'M12 4v11m0 0-4.5-4.5M12 15l4.5-4.5M5 19.5h14', search: 'M16 16l4.5 4.5M10.5 17a6.5 6.5 0 1 1 0-13 6.5 6.5 0 0 1 0 13', chev: 'M6 9l6 6 6-6', x: 'M6 6l12 12M18 6 6 18', check: 'M5 12.5 10 17 19 7.5',
  play: 'M8 5v14l11-7z', folder: 'M3 7a2 2 0 0 1 2-2h4l2 2h8a2 2 0 0 1 2 2v8a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2z', trash: 'M4 7h16M9 7V4h6v3M6 7l1 13h10l1-13', rec: 'M12 18a6 6 0 1 0 0-12 6 6 0 0 0 0 12', warn: 'M12 8v5m0 3v.2M12 3 2 20h20z',
  ball: 'M12 21a9 9 0 1 0 0-18 9 9 0 0 0 0 18m0-13 4 3-1.5 4.5h-5L8 11zm0 0V3m4 8 4.6-1.6M14.500 15.500l3 4M9.500 15.500l-3 4M8 11 3.400 9.400', target: 'M12 21a9 9 0 1 0 0-18 9 9 0 0 0 0 18m0-4a5 5 0 1 0 0-10 5 5 0 0 0 0 10m0-4a1 1 0 1 0 0-2 1 1 0 0 0 0 2',
  hat: 'M3 18h18M6 18V6h12v12M6 14h12', wing: 'M3 7c5 0 9 2 11 6l7-2-4 7c-6 1-11-3-14-11', scope: 'M12 19a7 7 0 1 0 0-14 7 7 0 0 0 0 14M12 2v6m0 8v6M2 12h6m8 0h6', bolt: 'M13 2 5 14h6l-1 8 9-13h-6z', car: 'M3 16v-3l3-1 3-4h7l3 4 2 1v3zM7.500 18a2 2 0 1 0 0-4 2 2 0 0 0 0 4m9 0a2 2 0 1 0 0-4 2 2 0 0 0 0 4',
  clock: 'M12 21a9 9 0 1 0 0-18 9 9 0 0 0 0 18m0-14v5l3.500 2', hourglass: 'M6 3h12M6 21h12M7 3c0 6 10 6 10 18M17 3c0 6-10 6-10 18', glove: 'M7 21v-6l-3-4 2-2 2 2V5h3v5V3h3v7-6h3v10c0 3-1 4-2 7z', shield: 'M12 3l8 3v6c0 5-3.500 7.500-8 9-4.500-1.500-8-4-8-9V6z', lock: 'M5 11h14v10H5zM8 11V7a4 4 0 0 1 8 0v4', zero: 'M12 20c3 0 5-3.500 5-8s-2-8-5-8-5 3.500-5 8 2 8 5 8',
  wall: 'M3 5h18v14H3zM3 10h18M3 14.500h18M9 5v5m6 0v4.500M9 14.500V19', clear: 'M4 20 14 10M20 4l-6 6m0-6h6v6M4 12a8 8 0 0 1 4-7', pass: 'M4 17c3-9 9-11 15-9m-5-4 5.500 4L16 13', link: 'M10 14a4 4 0 0 0 6 0l3-3a4 4 0 0 0-6-6l-1 1m2 4a4 4 0 0 0-6 0l-3 3a4 4 0 0 0 6 6l1-1', center: 'M3 6v12m18-12v12M6 12h5m-2-2.500 2.500 2.500L9 14.500M18 12h-3', star: 'm12 3 2.700 5.800 6.300.8-4.600 4.300 1.200 6.300L12 17l-5.600 3.200 1.200-6.300L3 9.600l6.300-.8z',
  people: 'M9 11a3.500 3.500 0 1 0 0-7 3.500 3.500 0 0 0 0 7m-6.500 9c0-4 3-6 6.500-6s6.500 2 6.500 6M16 11a3 3 0 1 0 0-6m2 9c2.500.8 3.500 3 3.500 6', gear: 'M12 15.500a3.500 3.500 0 1 0 0-7 3.500 3.500 0 0 0 0 7M12 2.500v3m0 13v3M2.500 12h3m13 0h3M5.300 5.300l2.100 2.100m9.200 9.200 2.100 2.100m0-13.400-2.100 2.100m-9.200 9.200-2.100 2.100', boom: 'm12 2 2 6 6-3-3 6 5 3-6 1 1 6-5-4-5 4 1-6-6-1 5-3-3-6 6 3z',
  cloud: 'M7 18a4 4 0 0 1-.500-8A6 6 0 0 1 18 9.500a4.300 4.300 0 0 1-.500 8.500z', reset: 'M4 12a8 8 0 1 0 3-6.200M4 4v5h5', spark: 'M12 2v6m0 8v6M2 12h6m8 0h6M6 6l3 3m6 6 3 3m0-12-3 3m-6 6-3 3', double: 'M8 17a5 5 0 1 0 0-10 5 5 0 0 0 0 10m8 0a5 5 0 1 0 0-10', ceiling: 'M3 4h18M12 20V8m-4 4 4-4 4 4', flag: 'M5 21V4h13l-3 4.500L18 13H5', road: 'M7 21 10 3m7 18L14 3m-2 1v3m0 4v3m0 4v3', speed: 'M4 18a9 9 0 1 1 16 0M12 14l4-5',
  flame: 'M12 21c4 0 6.500-2.500 6.500-6.500C18.500 9 13 8 13 2.500 8 5 5.500 9.500 5.500 14.500 5.500 18.500 8 21 12 21m0 0c-2 0-3-1.500-3-3 0-2 3-3 3-5 2 2 3 3 3 5s-1 3-3 3', pad: 'M12 18c5 0 9-1.300 9-3s-4-3-9-3-9 1.300-9 3 4 3 9 3m0-6V4m-3 3 3-3 3 3', mask: 'M3 8c6-2 12-2 18 0 0 6-3 9-6 9-1.500 0-2-2-3-2s-1.500 2-3 2c-3 0-6-3-6-9m4 3h2.500m5 0H17', cal: 'M4 6h16v14H4zM4 10.500h16M8 3.500v4m8-4v4', cup: 'M7 4h10v6a5 5 0 0 1-10 0zM7 6H3.500c0 3.500 1.500 5 4 5M17 6h3.500c0 3.500-1.500 5-4 5M12 15v5m-4 0h8',
  back: 'M4 17 10 11l4 4 6-8m-5 0h5v5', crown: 'M4 18h16l1-11-5 4-4-7-4 7-5-4z', dice: 'M4 4h16v16H4zM8.500 8.500v.1m7-.1v.1m-3.500 3.400v.1m-3.500 3.400v.1m7-.1v.1', grid: 'M4 4h6v6H4zm10 0h6v6h-6zM4 14h6v6H4zm10 0h6v6h-6z',
};
const ic = name => { const s = document.createElement('span'); s.innerHTML = `<svg class="ic" viewBox="0 0 24 24" aria-hidden="true"><path d="${ICONS[name] || ICONS.star}"/></svg>`; return s.firstChild; };

// ---------- Formatting ----------
const clamp = (v, lo, hi) => Math.max(lo, Math.min(hi, v));
const pct = (a, b) => (b ? Math.round(100 * a / b) : 0);
const int = n => Math.round(n || 0).toLocaleString(LOCALE);
const fix = (v, d = 0, unit = '') => (v == null || !Number.isFinite(v) ? '—' : v.toLocaleString(LOCALE, { minimumFractionDigits: d, maximumFractionDigits: d }) + unit);
const rate = r => fix(r, 2);
const dur = s => { s = Math.max(0, Math.round(s || 0)); return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`; };
const plural = (n, word, many = `${word}s`) => `${int(n)} ${n === 1 ? word : many}`;
const day = (d, long) => { const x = new Date(d), y = x.getFullYear() !== new Date().getFullYear();
  return x.toLocaleDateString(LOCALE, { ...(long ? { weekday: 'long' } : {}), day: 'numeric', month: long ? 'long' : 'short', ...(y ? { year: 'numeric' } : {}) }); };
const clock = d => new Date(d).toLocaleTimeString(LOCALE, { hour: '2-digit', minute: '2-digit' });
const when = d => `${day(d)}, ${clock(d)}`;
const rateClass = r => (r == null ? '' : r >= 1.1 ? 'good' : r < 0.9 ? 'bad' : '');
const winClass = (w, n) => (!n ? 'faint' : w / n >= 0.55 ? 'good' : w / n < 0.45 ? 'bad' : '');
const errText = e => String(e?.message || e).replace(/^Error invoking remote method[^:]*:\s*(Error:\s*)?/, '');
// The level as a boost gauge: three quarters of a ring, filled by the XP towards the next level.
const gauge = (n, share, { big = false, label = '' } = {}) => { const r = big ? 43 : 42, arc = 1.5 * Math.PI * r, all = 2 * Math.PI * r, turn = 'rotate(135 50 50)', w = big ? 9 : 10;
  return h('span', { class: `gauge ${big ? 'big' : ''}` }, svg('svg', { viewBox: '0 0 100 100', 'aria-hidden': 'true' }, svg('circle', { class: 'track', cx: 50, cy: 50, r, 'stroke-width': w, 'stroke-dasharray': `${arc} ${all}`, transform: turn }),
    share > 0 ? svg('circle', { class: 'fill', cx: 50, cy: 50, r, 'stroke-width': w, 'stroke-dasharray': `${arc * clamp(share, 0.02, 1)} ${all}`, transform: turn }) : null), h('b', {}, n), label ? h('small', {}, label) : null); };
// The match scoreboard from the top of the game's screen: team colour, clock, team colour. Yours is on the left.
const hud = (m, cls = '') => h('span', { class: `hud ${cls}`, 'aria-label': `${m.score.mine} to ${m.score.theirs}, ${m.won ? 'won' : m.won === false ? 'lost' : 'no result'}` }, h('i', { style: { '--team': teamCss(m.team ?? 0) } }, m.score.mine), h('span', { class: m.overtime ? 'ot' : '' }, m.overtime ? 'Overtime' : dur(m.duration)), h('i', { style: { '--team': teamCss(1 - (m.team ?? 0)) } }, m.score.theirs));
// The same score for table rows: only the winner's half is filled with the team colour.
const bug = (m, cls = '') => h('span', { class: `bug ${cls}`, 'aria-label': `${m.score.mine} to ${m.score.theirs}, ${m.won ? 'won' : m.won === false ? 'lost' : 'no result'}` }, h('i', { class: m.won ? 'won' : '', style: { '--team': teamCss(m.team ?? 0) } }, m.score.mine), h('i', { class: m.won === false ? 'won' : '', style: { '--team': teamCss(1 - (m.team ?? 0)) } }, m.score.theirs));
const starsEl = n => h('span', { class: 'stars', 'aria-label': `${n} of 3 stars` }, '★'.repeat(n), h('s', {}, '★'.repeat(Math.max(0, 3 - n))));
const bar = (share, cls = '') => h('div', { class: `bar ${cls}` }, h('i', { style: { width: `${clamp(100 * (share || 0), 0, 100)}%` } }));
const spin = () => h('div', { class: 'spin', role: 'progressbar', 'aria-label': 'Loading' });
const empty = (title, text, ...more) => h('div', { class: 'empty' }, h('h2', {}, title), text, ...more.filter(Boolean).map(m => h('div', {}, m)));

// ---------- Overlays ----------
function toast(msg, kind = '') { const t = h('div', { class: `toast ${kind}` }, msg); $('#toasts').append(t); setTimeout(() => t.remove(), kind === 'error' ? 7000 : 3500); }
async function guard(fn, ok) { try { const r = await fn(); if (ok) toast(ok); return r; } catch (e) { toast(errText(e), 'error'); return undefined; } }
// A popover under its button, kept inside the window. Returns { el, close }.
function popover(anchor, content, { cls = '', end = false, onclose } = {}) {
  if (anchor._pop) { anchor._pop.close(); return null; }
  const el = h('div', { class: `pop ${cls}`, popover: 'auto' }, content);
  const place = () => { const r = anchor.getBoundingClientRect(), w = el.offsetWidth, x = end ? r.right - w : r.left;
    el.style.left = `${clamp(x, 10, Math.max(10, innerWidth - w - 10))}px`; el.style.top = `${r.bottom + 7 + el.offsetHeight > innerHeight && r.top > el.offsetHeight + 12 ? r.top - el.offsetHeight - 7 : r.bottom + 7}px`; };
  const handle = { el, place, close: () => el.matches(':popover-open') && el.hidePopover() };
  el.addEventListener('toggle', e => { if (e.newState !== 'closed') return; anchor.setAttribute('aria-expanded', 'false'); el.remove(); setTimeout(() => { anchor._pop = null; }, 0); onclose?.(); });
  document.body.append(el); el.showPopover({ source: anchor }); anchor._pop = handle; anchor.setAttribute('aria-expanded', 'true'); place();
  el.addEventListener('keydown', e => {
    if (e.key !== 'ArrowDown' && e.key !== 'ArrowUp') return;
    const items = [...el.querySelectorAll('input, .item')].filter(x => !x.hidden), i = items.indexOf(document.activeElement);
    items[(i + (e.key === 'ArrowDown' ? 1 : -1) + items.length) % items.length]?.focus(); e.preventDefault();
  });
  return handle;
}
// Options: [value, label, hint]. A search box appears for long lists.
function openList(anchor, options, value, onpick, opts = {}) {
  let p;
  const items = options.map(([v, label, hint]) => h('button', { class: 'item', role: 'menuitemradio', 'aria-checked': String(v === value), onclick: () => { p.close(); onpick(v); } }, h('span', { class: 'ell' }, label), hint != null ? h('small', {}, hint) : null));
  const q = options.length > 10 ? h('input', { type: 'search', placeholder: 'Search', 'aria-label': 'Search', oninput: () => items.forEach((el, i) => { el.hidden = !options[i][1].toLowerCase().includes(q.value.toLowerCase()); }),
    onkeydown: e => { if (e.key === 'Enter') items.find(x => !x.hidden)?.click(); } }) : null;
  p = popover(anchor, [q, items], opts); (q || items.find(x => x.getAttribute('aria-checked') === 'true') || items[0])?.focus();
}
function picker(label, options, value, onpick) {
  const cur = options.find(o => o[0] === value) || options[0] || ['', '—'];
  const btn = h('button', { class: 'picker', 'aria-haspopup': 'menu', onclick: () => openList(btn, options, value, onpick) }, label, h('b', { class: 'ell' }, cur[1]), ic('chev'));
  return btn;
}
const seg = (options, value, onpick, label) => h('div', { class: 'seg', role: 'group', 'aria-label': label }, options.map(([v, l]) => h('button', { 'aria-pressed': String(v === value), onclick: () => onpick(v) }, l)));
const tabs = (options, value, onpick) => h('div', { class: 'tabs', role: 'tablist' }, options.map(([v, l, n]) => h('button', { role: 'tab', 'aria-selected': String(v === value), onclick: () => onpick(v) }, l, n ? h('i', {}, n) : null)));
// Modal dialog. `locked` dialogs only close from code (a running job).
function dialog(content, { wide = false, locked = false, onclose } = {}) {
  const el = h('dialog', { class: wide ? 'wide' : '', closedby: locked ? 'none' : 'any' }, content);
  const title = el.querySelector('h1'); if (title) { title.id = 'dlg-title'; el.setAttribute('aria-labelledby', 'dlg-title'); }
  el.addEventListener('cancel', e => { if (locked) e.preventDefault(); });
  el.addEventListener('close', () => { el.remove(); onclose?.(); });
  document.body.append(el); el.showModal();
  return { el, close: () => el.open && el.close(), set: (...nodes) => el.replaceChildren(...nodes.flat(Infinity).filter(Boolean)) };
}
const actions = (...b) => h('div', { class: 'actions' }, b);

// ---------- Themes ----------
const THEMES = [
  { id: 'arena', name: 'Arena', bg: '#0a1530', fg: '#eef4ff', accent: '#1878f2', heat: '#ffa51f' }, { id: 'orange', name: 'Orange side', bg: '#1c0f0a', fg: '#fff3ea', accent: '#f06a12', heat: '#ffc23d' },
  { id: 'boost', name: 'Boost', bg: '#14120d', fg: '#f7f3e8', accent: '#ffb727' }, { id: 'titanium', name: 'Titanium', bg: '#121419', fg: '#eceff4', accent: '#c4cad2' },
  { id: 'neon', name: 'Neo Tokyo', bg: '#160c2a', fg: '#f6eeff', accent: '#e8358f', heat: '#4fd8ff' }, { id: 'pitch', name: 'Pitch', bg: '#081a14', fg: '#ebf6f0', accent: '#35b56f' },
  { id: 'snow', name: 'Snow day', bg: '#eef3fa', fg: '#101a2e', accent: '#1665d8', heat: '#e07a00' },
];
const luma = hex => { const [r, g, b] = [1, 3, 5].map(i => parseInt(hex.slice(i, i + 2), 16) / 255).map(c => (c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4)); return 0.2126 * r + 0.7152 * g + 0.0722 * b; };
function applyTheme(ui = {}) {
  const base = THEMES.find(t => t.id === ui.look) || THEMES[0], accent = /^#[0-9a-f]{6}$/i.test(ui.accent || '') ? ui.accent : base.accent, root = document.documentElement;
  for (const [k, v] of [['--bg', base.bg], ['--fg', base.fg], ['--accent', accent], ['--heat', base.heat || accent], ['--accent-ink', luma(accent) > 0.3 ? '#111214' : '#ffffff']]) root.style.setProperty(k, v);
  root.dataset.look = base.id; root.dataset.mode = luma(base.bg) > 0.5 ? 'light' : 'dark';
  try { localStorage.setItem('look', JSON.stringify({ look: base.id, accent: ui.accent })); } catch {}
}
try { applyTheme(JSON.parse(localStorage.getItem('look')) || {}); } catch { applyTheme(); }
const css = name => getComputedStyle(document.documentElement).getPropertyValue(name).trim();
// The layout is drawn for 1920 × 1000; bigger windows get a gentle zoom so text does not shrink into a corner.
function applyScale() {
  const now = api.getZoom(), want = S.settings?.ui?.scale || Math.round(clamp(Math.min(innerWidth * now / 1920, innerHeight * now / 1000) ** 0.85, 1, 2) * 20) / 20;
  if (Math.abs(now - want) >= 0.035) api.setZoom(want);
}
let scaleTimer; addEventListener('resize', () => { clearTimeout(scaleTimer); scaleTimer = setTimeout(applyScale, 150); });

// ---------- State and routing ----------
// `who` is null for you, or the player whose numbers are shown.
const S = { me: null, who: null, whoName: '', list: null, progress: null, settings: null, env: null, clips: [], mode: 'all', period: 'all', cleanup: null };
const PAGES = {}; // name: { title, render(root, ...args) }
const NAV = [['overview', 'Overview'], ['matches', 'Matches'], ['modes', 'Modes'], ['stats', 'Stats'], ['trophies', 'Trophies'], ['highlights', 'Highlights'], ['clips', 'Clips'], ['players', 'Players'], ['compare', 'Compare']];
const route = () => { const [name, ...args] = location.hash.replace(/^#\/?/, '').split('/').map(decodeURIComponent); return { name: PAGES[name] ? name : 'overview', args }; };
const go = (...parts) => { const hash = '#/' + parts.map(encodeURIComponent).join('/'); if (location.hash === hash) render(); else location.hash = hash; };
let drawn = '';
function render({ keep = false } = {}) {
  const { name, args } = route(), main = $('#main'), key = location.hash, top = main.scrollTop;
  S.cleanup?.(); S.cleanup = null;
  const root = h('div', { class: 'page' }), group = name === 'match' || name === 'session' ? 'matches' : name;
  for (const a of document.querySelectorAll('#nav a')) a.dataset.page === group ? a.setAttribute('aria-current', 'page') : a.removeAttribute('aria-current');
  if (!S.list && !PAGES[name].early) root.append(spin()); else PAGES[name].render(root, ...args);
  main.replaceChildren(root);
  main.scrollTop = keep || key === drawn ? top : 0; drawn = key;
}
const redraw = () => render({ keep: true });
addEventListener('hashchange', () => render());
const pageHead = (title, sub, ...tools) => h('header', { class: 'page-head' }, h('div', { class: 'grow' }, h('h1', {}, title), sub ? h('p', {}, sub) : null), tools);
const block = (title, note, ...children) => h('section', { class: 'block' }, h('div', { class: 'block-head' }, h('h2', {}, title), typeof note === 'string' ? h('span', { class: 'grow' }, note) : note), children);
// Runs async work inside a placeholder and swaps in the result unless the page changed meanwhile.
const later = fn => { const host = h('div', {}, spin()); fn().then(n => host.replaceChildren(...[n].flat(Infinity).filter(Boolean)), e => host.replaceChildren(h('div', { class: 'note err' }, errText(e)))); return host; };
