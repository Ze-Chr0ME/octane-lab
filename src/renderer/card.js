'use strict';
// The shareable player card: a 1200 × 630 picture in the current theme, with the level gauge and the best emblems.
async function drawCard() {
  const W = 1200, Hh = 630, name = S.who ? S.whoName : S.me.name || 'Player';
  await Promise.all(['italic 800 80px Saira', '750 80px Saira', '500 24px Saira', '800 80px "Exo 2"'].map(f => document.fonts.load(f, `${name} 0Az`)));
  const c = h('canvas', { width: W, height: Hh, style: { width: '100%' } }), x = c.getContext('2d'), p = S.progress, r = record(S.list), fg = css('--fg'), bg = css('--bg'), acc = css('--accent'), heat = css('--heat'), mix = (a, n, b) => `color-mix(in oklab, ${a} ${n}%, ${b})`, muted = mix(fg, 70, bg);
  const text = (t, px, py, size, { color = fg, weight = 750, align = 'left', max, italic = false, stretch = 'condensed' } = {}) => { x.font = `${italic ? 'italic ' : ''}${weight} ${size}px Saira, "Exo 2", "Segoe UI", sans-serif`; x.fontStretch = stretch; x.fillStyle = color; x.textAlign = align; x.fillText(t, px, py, max); };
  const small = (t, px, py, o = {}) => text(t, px, py, o.size || 22, { color: muted, weight: 500, stretch: 'semi-condensed', ...o });
  x.fillStyle = bg; x.fillRect(0, 0, W, Hh); const light = x.createRadialGradient(820, -80, 0, 820, -80, 760); light.addColorStop(0, mix(acc, 46, bg)); light.addColorStop(1, bg); x.fillStyle = light; x.fillRect(0, 0, W, Hh);
  text(name, 60, 138, 84, { weight: 800, italic: true, max: 780 }); small(`${plural(r.n, 'match', 'matches')}, ${r.w} won and ${r.l} lost`, 62, 182, { size: 25 });
  [['Win rate', r.rate == null ? '—' : `${Math.round(100 * r.rate)}%`], ['Rating', rate(r.rating)], ['Goals', fix(STAT.goals.agg(S.list), 2)], ['Assists', fix(STAT.assists.agg(S.list), 2)], ['Saves', fix(STAT.saves.agg(S.list), 2)]].forEach(([k, v], i) => { const px = 62 + i * 158; text(v, px, 312, 58); small(k, px, 346); });
  // The level gauge.
  const gx = 1020, gy = 210, from = 0.75 * Math.PI, sweep = 1.5 * Math.PI; x.lineWidth = 22; x.strokeStyle = mix(fg, 21, bg); x.beginPath(); x.arc(gx, gy, 118, from, from + sweep); x.stroke();
  const glow = x.createLinearGradient(gx - 118, gy + 118, gx + 118, gy - 118); glow.addColorStop(0, mix(heat, 70, '#ff3333')); glow.addColorStop(1, heat); x.strokeStyle = glow; x.beginPath(); x.arc(gx, gy, 118, from, from + sweep * clamp(p.level.into / p.level.need, 0.02, 1)); x.stroke();
  text(p.level.level, gx - 4, gy + 38, 112, { weight: 800, italic: true, align: 'center', max: 180 }); text('LEVEL', gx, gy + 112, 24, { weight: 650, italic: true, align: 'center', color: muted });
  x.fillStyle = mix(fg, 21, bg); x.fillRect(62, 398, W - 124, 1);
  // The five best trophies.
  const top = [...p.trophies].filter(t => t.tier).sort((a, b) => b.tier - a.tier || b.value / b.tiers[4] - a.value / a.tiers[4]).slice(0, 5);
  top.forEach((t, i) => {
    const px = 62 + i * 220, tier = p.tiers[t.tier - 1], color = css(`--${tier.id}`), tone = { hi: mix(color, 78, '#fff'), mid: color, lo: mix(color, 62, '#050a18'), core: mix(color, 22, '#0a1226') };
    x.save(); x.translate(px, 428); x.scale(1.2, 1.2); x.translate(8, 6); for (const [cls, d] of emblem(t.tier)) { x.fillStyle = tone[cls]; x.fill(new Path2D(d)); }
    x.translate(20.5, 18.5); x.scale(0.96, 0.96); x.strokeStyle = mix(color, 55, '#fff'); x.lineWidth = 2; x.stroke(new Path2D(ICONS[t.icon] || ICONS.star)); x.restore();
    text(t.name.toUpperCase(), px, 556, 21, { weight: 700, italic: true, max: 204 }); small(tier.name, px, 584, { color, size: 19 });
  });
  text('OCTANE LAB', W - 62, 70, 20, { weight: 800, italic: true, align: 'right', color: muted });
  return c;
}
async function playerCard() {
  const canvas = await drawCard(), save = h('button', { class: 'btn primary', onclick: async () => { save.disabled = true; const file = await guard(() => api.saveCard(canvas.toDataURL('image/png'))); save.disabled = false; if (file) toast('Copied. Paste it in Discord with Ctrl+V'); } }, 'Copy and save picture');
  const d = dialog([h('h1', {}, 'Player card'), canvas, h('p', { style: { marginTop: '14px' } }, 'Copies the picture and keeps a PNG in Pictures, in the Octane Lab folder.'), actions(h('button', { class: 'btn', onclick: () => d.close() }, 'Close'), save)], { wide: true });
}
