'use strict';
// The session pitch: every goal of a session as the flight the ball really took, seen from the main stand.
// You always attack to the right.
const VIEW = { back: 11500, up: 5900, half: 5120, side: 4096, goalW: 893, goalH: 643, goalD: 880, corner: 1152 };
function camera(W, top) {
  const a = Math.atan(VIEW.up / VIEW.back), cos = Math.cos(a), sin = Math.sin(a), depth = (y, z) => (y + VIEW.back) * cos - (z - VIEW.up) * sin, rise = (y, z) => (y + VIEW.back) * sin + (z - VIEW.up) * cos;
  const F = 0.455 * W * depth(-VIEW.side, 0) / VIEW.half, far = F * rise(VIEW.side, 0) / depth(VIEW.side, 0), cy = top + far, to = ([x, y, z = 0]) => [W / 2 + F * x / depth(y, z), cy - F * rise(y, z) / depth(y, z)];
  // Where on the grass a screen row lies, for painting text onto it.
  const row = sy => { const k = (cy - sy) / F, y = (VIEW.up * (cos + k * sin)) / (sin - k * cos) - VIEW.back; return { y, scale: F / depth(y, 0) }; };
  return { to, row, height: Math.ceil(to([0, -VIEW.side - 260])[1]) };
}
function paintPitch(canvas, W, goals, progress) {
  const top = Math.max(70, W * 0.055), cam = camera(W, top), Hh = cam.height, dpr = devicePixelRatio || 1; canvas.width = W * dpr; canvas.height = Hh * dpr; canvas.style.height = `${Hh}px`;
  const x = canvas.getContext('2d'), chalk = css('--fg'), { half, side, corner: c, goalW, goalH, goalD } = VIEW; x.setTransform(dpr, 0, 0, dpr, 0, 0); x.lineJoin = x.lineCap = 'round';
  const line = (pts, close) => { x.beginPath(); pts.forEach((p, i) => x[i ? 'lineTo' : 'moveTo'](...cam.to(p))); if (close) x.closePath(); };
  const outline = [[-half + c, -side], [half - c, -side], [half, -side + c], [half, side - c], [half - c, side], [-half + c, side], [-half, side - c], [-half, -side + c]];
  line(outline, true); x.fillStyle = css('--lift'); x.fill();
  x.globalAlpha = 0.5; x.strokeStyle = chalk; x.lineWidth = Math.max(1.6, W / 700); line(outline, true); x.stroke(); line([[0, -side], [0, side]]); x.stroke(); line(Array.from({ length: 49 }, (_, i) => [1000 * Math.cos(i * Math.PI / 24), 1000 * Math.sin(i * Math.PI / 24)]), true); x.stroke();
  for (const s of [-1, 1]) { const a = s * half, b = s * (half + goalD); // goal frame with a simple net
    x.globalAlpha = 0.22; x.lineWidth = 1; for (let i = 0; i <= 8; i++) { const y = -goalW + i * goalW / 4; line([[a, y, goalH], [b, y, goalH * 0.7], [b, y, 0]]); x.stroke(); } for (let i = 0; i <= 4; i++) { line([[b, -goalW, i * goalH * 0.175], [b, goalW, i * goalH * 0.175]]); x.stroke(); }
    x.globalAlpha = 1; x.lineWidth = Math.max(2.4, W / 480); line([[a, -goalW, 0], [a, -goalW, goalH], [a, goalW, goalH], [a, goalW, 0]]); x.stroke(); }
  const kind = g => (g.mine ? 2 : g.ours ? 1 : 0), look = [[css('--loss'), 1.7, 0.7], [chalk, 1.8, 0.62], [css('--heat'), 3.2, 1]];
  [...goals].sort((a, b) => kind(a) - kind(b)).forEach((g, n) => {
    const [color, width, alpha] = look[kind(g)], done = clamp(progress * 1.5 - 0.5 * n / Math.max(1, goals.length), 0, 1), pts = g.path.slice(0, Math.max(2, Math.ceil(g.path.length * done))); if (!done) return;
    const flight = () => { x.beginPath(); const p = pts.map(cam.to); x.moveTo(...p[0]); for (let i = 1; i < p.length - 1; i++) x.quadraticCurveTo(...p[i], (p[i][0] + p[i + 1][0]) / 2, (p[i][1] + p[i + 1][1]) / 2); x.lineTo(...p.at(-1)); };
    x.globalAlpha = 0.24; x.strokeStyle = '#000'; x.lineWidth = width; line(pts.map(p => [p[0], p[1], 0])); x.stroke(); // shadow on the grass
    x.globalAlpha = alpha * (g.lit === false ? 0.25 : 1); x.strokeStyle = color; x.lineWidth = g.lit ? width + 2 : width; flight(); x.stroke();
    const [bx, by] = cam.to(pts.at(-1)); x.fillStyle = color; dot(x, bx, by, g.mine ? 5.5 : 3.2);
  });
  x.globalAlpha = 1; return cam;
}
function sessionPitch(session) {
  const list = session.ids.map(byId).filter(Boolean), canvas = h('canvas', { role: 'img', 'aria-label': `Goals of the session on the pitch, ${session.wins} matches won and ${session.losses} lost` }), marks = h('div'), tip = h('div', { class: 'tip', hidden: true }), key = h('p', { class: 'pitch-key' });
  const host = h('div', { class: 'pitch bleed' }, canvas, marks, tip, key); let goals = [], shown = 0, w = 0;
  const paint = () => { if (!host.clientWidth) return null; return paintPitch(canvas, host.clientWidth, goals, shown); };
  const place = () => { const cam = paint(); if (!cam) return;
    marks.replaceChildren(...goals.map(g => { const [px, py] = cam.to(g.path[0]), m = byId(g.matchId), text = `${g.mine ? (S.who ? S.whoName : 'You') : g.scorer || 'Own goal'} in the ${m.score.mine}:${m.score.theirs}, ${dur(g.t)}`;
      const over = () => { for (const o of goals) o.lit = o === g; paint(); tip.textContent = text; tip.hidden = false; const half = tip.offsetWidth / 2; tip.style.left = `${clamp(px, half + 8, host.clientWidth - half - 8)}px`; tip.style.top = `${py}px`; }, out = () => { for (const o of goals) delete o.lit; tip.hidden = true; paint(); };
      return h('button', { class: g.mine ? 'mine' : g.ours ? 'ours' : 'theirs', style: { left: `${px}px`, top: `${py}px` }, 'aria-label': `Watch: ${text}`, onmouseenter: over, onmouseleave: out, onfocus: over, onblur: out, onclick: () => openMoment(g.matchId, { t: g.t, start: Math.max(0, g.t - 7) }) }); }));
    const mine = goals.filter(g => g.mine).length, ours = goals.filter(g => g.ours && !g.mine).length, theirs = goals.length - mine - ours;
    key.replaceChildren(...[mine && h('span', { class: 'mine' }, `${S.who ? S.whoName : 'You'} ${mine}`), ours && h('span', { class: 'ours' }, `teammates ${ours}`), theirs && h('span', { class: 'theirs' }, `against ${theirs}`), list.some(m => /dropshot|hoops/.test(m.playlist?.category || '')) && h('span', { class: 'left-out' }, 'Dropshot and Hoops goals not drawn')].filter(Boolean)); };
  api.goals(session.ids, S.who || undefined).then(g => {
    goals = g.filter(x => list.some(m => m.id === x.matchId)); const start = performance.now(), still = matchMedia('(prefers-reduced-motion: reduce)').matches || document.hidden; place();
    const step = now => { if (!host.isConnected) return; shown = still ? 1 : 1 - (1 - clamp((now - start) / 1300, 0, 1)) ** 3; paint(); if (shown < 1) requestAnimationFrame(step); }; requestAnimationFrame(step);
  }).catch(() => {}); // without paths the empty pitch still stands
  new ResizeObserver(() => requestAnimationFrame(() => { if (host.clientWidth && host.clientWidth !== w) { w = host.clientWidth; place(); } })).observe(host);
  return host;
}
// What happened, in the order it happened. Every clause comes from the results.
function sessionStory(s) {
  const ms = s.ids.map(byId).filter(m => m && m.won != null).sort((a, b) => Date.parse(a.date) - Date.parse(b.date)), n = ms.length, w = ms.filter(m => m.won).length, l = n - w, last = ms.at(-1), times = k => (k === 1 ? 'once' : k === 2 ? 'twice' : `${k} times`);
  const word = k => ['no', 'one', 'two', 'three', 'four', 'five', 'six', 'seven', 'eight', 'nine', 'ten'][k] || String(k), You = S.who ? 'They' : 'You';
  if (n < 2) return '';
  let run = 0, best = 0, end = 0; ms.forEach((m, i) => { run = m.won ? run + 1 : 0; if (run > best) { best = run; end = i; } });
  let tail = 1; while (tail < n && ms[n - 1 - tail].won === last.won) tail++;
  const parts = []; if (best >= 3 && best < n) parts.push(`${You} won ${word(best)} in a row${end === n - 1 ? ' to finish' : end === best - 1 ? ' to start' : ''}`);
  if (!last.won && tail < n) parts.push(tail === 1 ? `the last one got away${last.overtime ? ' in overtime' : ''}` : `the last ${word(tail)} got away${last.overtime ? ', the final one in overtime' : ''}`);
  else if (last.won && tail >= 2 && tail < n && end !== n - 1) parts.push(`${parts.length ? '' : `${You} `}finished with ${word(tail)} straight wins`);
  let text = parts.length === 2 ? `${parts[0]}, then ${parts[1]}.` : parts.length ? `${parts[0][0].toUpperCase()}${parts[0].slice(1)}.` : `${word(n)[0].toUpperCase()}${word(n).slice(1)} matches.`;
  const ot = ms.filter(m => m.overtime).length; if (ot > 1) text += ` It went to overtime ${times(ot)}.`;
  return text;
}
