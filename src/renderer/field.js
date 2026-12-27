'use strict';
// Top-down arena drawing shared by goals conceded, heatmaps and the 2D replay. Blue goal on the left.
const TEAM = ['#4d95ff', '#ff8b3d'], TEAM_NAME = ['Blue', 'Orange'];
const teamCss = t => (t === 0 ? 'var(--blue)' : t === 1 ? 'var(--orange)' : 'inherit');
const SOCCAR = { kind: 'soccar', hx: 4096, hy: 5120, goalW: 893, goalD: 880, corner: 1152, circle: 1000, pads: true };
const LAYOUTS = { dropshot: { kind: 'hex', hx: 5312, hy: 4600, goalD: 0 }, hoops: { kind: 'box', hx: 2966, hy: 3581, goalD: 0, corner: 0, circle: 600 } };
// Unknown arenas get a box fitted to the positions seen, so nothing is drawn off the canvas.
function layoutOf(map, ...tracks) {
  const m = String(map || '').toLowerCase(), base = /shattershot|dropshot/.test(m) ? LAYOUTS.dropshot : /hoops/.test(m) ? LAYOUTS.hoops : SOCCAR;
  let mx = 0, my = 0;
  for (const a of tracks) for (let i = 0; i + 1 < (a?.length || 0); i += 3) if (a[i] != null) { mx = Math.max(mx, Math.abs(a[i])); my = Math.max(my, Math.abs(a[i + 1])); }
  if (mx <= base.hx * 1.04 && my <= (base.hy + base.goalD) * 1.04) return base;
  return { kind: 'box', hx: Math.ceil(mx * 1.03), hy: Math.ceil(my * 1.03), goalD: 0, corner: 0 };
}
const trackLayout = (map, tr) => layoutOf(map, tr?.ball, ...Object.values(tr?.cars || {}).map(c => c.p));
function fieldCanvas(draw, { layout = SOCCAR, maxH = 'max(380px, 100vh - 470px)' } = {}) {
  const L = layout, ly = L.hy + (L.goalD || 0), aspect = ly / L.hx;
  const canvas = h('canvas', { style: { width: `min(100%, calc(${maxH} * ${aspect.toFixed(4)}))`, aspectRatio: String(aspect), margin: '0 auto' } });
  canvas.repaint = () => {
    const r = canvas.getBoundingClientRect(), dpr = devicePixelRatio || 1; if (!canvas.isConnected || !r.width) return;
    canvas.width = Math.round(r.width * dpr); canvas.height = Math.round(r.height * dpr);
    const ctx = canvas.getContext('2d'), W = r.width, H = r.height, P = (x, y) => [(y + ly) * W / (2 * ly), (L.hx - x) * H / (2 * L.hx)];
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0); pitch(ctx, P, W, H, L); draw(ctx, P, { W, H, L });
  };
  const ro = new ResizeObserver(() => (canvas.isConnected ? canvas.repaint() : ro.disconnect())); ro.observe(canvas);
  return canvas;
}
const dot = (ctx, x, y, r) => { ctx.beginPath(); ctx.arc(x, y, r, 0, Math.PI * 2); ctx.fill(); };
const outlineOf = ({ kind, hx, hy, corner: c = 0 }) => (kind === 'hex' ? [[hx, 0], [hx / 2, hy], [-hx / 2, hy], [-hx, 0], [-hx / 2, -hy], [hx / 2, -hy]] : [[-hx + c, -hy], [hx - c, -hy], [hx, -hy + c], [hx, hy - c], [hx - c, hy], [-hx + c, hy], [-hx, hy - c], [-hx, -hy + c]]);
function pitch(ctx, P, W, H, L) {
  const line = css('--line-2'), { hx, hy } = L, c = L.corner || 0; ctx.clearRect(0, 0, W, H);
  const outline = outlineOf(L);
  ctx.beginPath(); outline.forEach(([x, y], i) => ctx[i ? 'lineTo' : 'moveTo'](...P(x, y))); ctx.closePath(); ctx.fillStyle = css('--lift'); ctx.fill(); ctx.strokeStyle = line; ctx.lineWidth = 1.5; ctx.stroke();
  for (const [t, s] of [[0, -1], [1, 1]]) { // goal mouths, or a tinted back wall where the arena has none
    ctx.strokeStyle = TEAM[t]; ctx.beginPath();
    if (L.kind === 'soccar') { const [ax, ay] = P(L.goalW, s * hy), [bx, by] = P(-L.goalW, s * (hy + L.goalD)); ctx.rect(Math.min(ax, bx), Math.min(ay, by), Math.abs(bx - ax), Math.abs(by - ay)); ctx.fillStyle = TEAM[t] + '2b'; ctx.fill(); }
    else { const half = L.kind === 'hex' ? hx / 2 : hx - c; ctx.lineWidth = 4; ctx.moveTo(...P(half, s * hy)); ctx.lineTo(...P(-half, s * hy)); }
    ctx.stroke(); ctx.lineWidth = 1.5;
  }
  ctx.strokeStyle = line; ctx.beginPath(); ctx.moveTo(...P(hx, 0)); ctx.lineTo(...P(-hx, 0)); ctx.stroke();
  if (L.circle) { const [cx, cy] = P(0, 0); ctx.beginPath(); ctx.arc(cx, cy, P(0, L.circle)[0] - cx, 0, Math.PI * 2); ctx.stroke(); }
  if (L.pads) { ctx.fillStyle = '#e8b93c99'; for (const [x, y] of [[3072, -4096], [-3072, -4096], [3072, 4096], [-3072, 4096], [3584, 0], [-3584, 0]]) dot(ctx, ...P(x, y), 3.5); }
}
const sampleAt = (tr, t) => { const ts = tr?.t || []; let lo = 0, hi = ts.length - 1; while (lo < hi) { const m = (lo + hi) >> 1; if (ts[m] < t) lo = m + 1; else hi = m; } return Math.max(0, lo); };
function drawHeat(ctx, P, { W, H, L }, pts, dots) {
  if (dots) { ctx.fillStyle = css('--heat'); for (const p of pts) dot(ctx, ...P(...p), 4); return; }
  // Counts per cell, blurred once and scaled up smoothly so the map reads as areas instead of pixels.
  const cell = 9, cols = Math.ceil(W / cell), rows = Math.ceil(H / cell), g = new Float32Array(cols * rows), b = new Float32Array(cols * rows);
  for (const p of pts) { const [px, py] = P(...p), c = Math.floor(px / cell), r = Math.floor(py / cell); if (c >= 0 && r >= 0 && c < cols && r < rows) g[r * cols + c]++; }
  for (let r = 0; r < rows; r++) for (let c = 0; c < cols; c++) { let s = 0, w = 0; for (let y = -4; y <= 4; y++) for (let x = -4; x <= 4; x++) if (r + y >= 0 && r + y < rows && c + x >= 0 && c + x < cols) { const k = Math.exp(-(x * x + y * y) / 5); s += k * g[(r + y) * cols + c + x]; w += k; } b[r * cols + c] = s / w; }
  const top = [...b].sort((x, y) => y - x)[Math.floor(b.length * 0.004)] || 1;
  const small = h('canvas', { width: cols, height: rows }), sc = small.getContext('2d'); sc.fillStyle = css('--heat');
  for (let i = 0; i < b.length; i++) { const k = Math.min(1, b[i] / top); if (k < 0.01) continue; sc.globalAlpha = 0.9 * k ** 0.7; sc.fillRect(i % cols, Math.floor(i / cols), 1, 1); }
  // Cars on the walls count, but the colour stays inside the lines and the goals.
  ctx.save(); ctx.beginPath(); outlineOf(L).forEach(([x, y], i) => ctx[i ? 'lineTo' : 'moveTo'](...P(x, y))); ctx.closePath();
  if (L.kind === 'soccar') for (const s of [-1, 1]) { const [ax, ay] = P(L.goalW, s * L.hy), [bx, by] = P(-L.goalW, s * (L.hy + L.goalD)); ctx.rect(Math.min(ax, bx), Math.min(ay, by), Math.abs(bx - ax), Math.abs(by - ay)); }
  ctx.clip(); ctx.imageSmoothingQuality = 'high'; ctx.drawImage(small, 0, 0, cols * cell, rows * cell); ctx.restore();
}
