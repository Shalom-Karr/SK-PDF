// Geometry and drawing shared by the page grid, the page editor and the save worker.
// "Base" coordinates: points, origin top left, y down, on the page as its file shows it.
// "View" coordinates: the same after this editor's crop and rotation.

export const FONTS = {
  Helvetica: { css: '"Liberation Sans", Helvetica, Arial, sans-serif', base: 0.9465 },
  Times: { css: '"Times New Roman", Times, serif', base: 0.9375 },
  Courier: { css: '"Courier New", Courier, monospace', base: 0.8665 },
};
export const LINE = 1.2;
export const PAD = 4;

export const cropOf = (p) => p.crop || { x: 0, y: 0, w: p.w, h: p.h };

export function viewSize(p) {
  const c = cropOf(p);
  return p.rot % 180 ? { w: c.h, h: c.w } : { w: c.w, h: c.h };
}

export function toBase(p, x, y) {
  const c = cropOf(p);
  const [u, v] = p.rot === 90 ? [y, c.h - x] : p.rot === 180 ? [c.w - x, c.h - y] : p.rot === 270 ? [c.w - y, x] : [x, y];
  return { x: u + c.x, y: v + c.y };
}

export function toView(p, x, y) {
  const c = cropOf(p);
  const u = x - c.x, v = y - c.y;
  const [a, b] = p.rot === 90 ? [c.h - v, u] : p.rot === 180 ? [c.w - u, c.h - v] : p.rot === 270 ? [v, c.w - u] : [u, v];
  return { x: a, y: b };
}

/** A rectangle given by two corners in view coordinates, as a base rectangle. */
export function rectToBase(p, x1, y1, x2, y2) {
  const a = toBase(p, x1, y1), b = toBase(p, x2, y2);
  return { x: Math.min(a.x, b.x), y: Math.min(a.y, b.y), w: Math.abs(a.x - b.x), h: Math.abs(a.y - b.y) };
}

export const fontCss = (it) => `${it.italic ? 'italic ' : ''}${it.bold ? 'bold ' : ''}${it.size}px ${FONTS[it.font].css}`;

export function inkPath(it) {
  const X = (f) => ((f - 0.5) * it.w).toFixed(2), Y = (f) => ((f - 0.5) * it.h).toFixed(2);
  let d = '';
  for (const s of it.strokes) {
    d += `M${X(s[0][0])} ${Y(s[0][1])}`;
    if (s.length === 1) d += `L${X(s[0][0])} ${Y(s[0][1])}`;
    for (let i = 1; i < s.length - 1; i++) {
      d += `Q${X(s[i][0])} ${Y(s[i][1])} ${X((s[i][0] + s[i + 1][0]) / 2)} ${Y((s[i][1] + s[i + 1][1]) / 2)}`;
    }
    if (s.length > 1) d += `L${X(s[s.length - 1][0])} ${Y(s[s.length - 1][1])}`;
  }
  return d;
}

export function drawItem(ctx, it, bitmaps) {
  ctx.save();
  ctx.translate(it.cx, it.cy);
  ctx.rotate((it.angle * Math.PI) / 180);
  ctx.globalAlpha = it.opacity ?? 1;
  if (it.type === 'mark') {
    ctx.globalCompositeOperation = 'multiply';
    ctx.fillStyle = it.color;
    ctx.fillRect(-it.w / 2, -it.h / 2, it.w, it.h);
  } else if (it.type === 'ink') {
    ctx.strokeStyle = it.color;
    ctx.lineWidth = it.width;
    ctx.lineCap = ctx.lineJoin = 'round';
    ctx.stroke(new Path2D(inkPath(it)));
  } else if (it.type === 'image') {
    const b = bitmaps?.get(it.asset);
    if (b) ctx.drawImage(b, -it.w / 2, -it.h / 2, it.w, it.h);
  } else if (it.type === 'text') {
    if (it.back) { ctx.fillStyle = '#fff'; ctx.fillRect(-it.w / 2, -it.h / 2, it.w, it.h); }
    if (it.border) {
      const t = it.size / 10;
      ctx.strokeStyle = it.color; ctx.lineWidth = t;
      ctx.strokeRect(-it.w / 2 + t / 2, -it.h / 2 + t / 2, it.w - t, it.h - t);
    }
    ctx.fillStyle = it.color;
    ctx.font = fontCss(it);
    ctx.direction = isRtl(it.text) ? 'rtl' : 'ltr';
    ctx.textAlign = it.align;
    const x = it.align === 'center' ? 0 : it.align === 'right' ? it.w / 2 - PAD : -it.w / 2 + PAD;
    it.text.split('\n').forEach((l, i) => ctx.fillText(l, x, -it.h / 2 + PAD + it.size * (FONTS[it.font].base + i * LINE)));
  }
  ctx.restore();
}

export const isRtl = (t) => /^[^A-Za-z\u00C0-\u024F]*[\u0590-\u08FF\uFB1D-\uFDFF\uFE70-\uFEFF]/.test(t);

/** Characters the fonts built into every PDF reader can show. */
export const isPlain = (t) => /^[\x20-\x7E\u00A0-\u00AC\u00AE-\u00FF\u20AC\u201A\u0192\u201E\u2026\u2020\u2021\u02C6\u2030\u0160\u2039\u0152\u017D\u2018\u2019\u201C\u201D\u2022\u2013\u2014\u02DC\u2122\u0161\u203A\u0153\u017E\u0178\n]*$/.test(t);

/** The page number as an ordinary text item, upright in the finished page. */
export function numberItem(p, i, total, n) {
  const { w, h } = viewSize(p);
  const num = n.start + i, last = n.start + total - 1;
  const text = n.format === 'of' ? `${num} of ${last}` : n.format === 'page' ? `Page ${num} of ${last}` : String(num);
  const [edge, align] = n.place.split('-');
  const bw = Math.min(200, w), bh = n.size * LINE + PAD * 2, m = 20;
  const x = align === 'left' ? m + bw / 2 : align === 'right' ? w - m - bw / 2 : w / 2;
  const c = toBase(p, x, edge === 'top' ? m + bh / 2 : h - m - bh / 2);
  return { type: 'text', text, cx: c.x, cy: c.y, w: bw, h: bh, angle: -p.rot, opacity: 1, font: 'Helvetica', size: n.size, color: '#222222', align };
}

/** Same formula as the CSS brightness() and contrast() filters. */
export function adjust(ctx, w, h, br, ct) {
  if (br === 100 && ct === 100) return;
  const img = ctx.getImageData(0, 0, w, h), d = img.data, lut = new Uint8ClampedArray(256);
  for (let i = 0; i < 256; i++) lut[i] = (Math.min(1, (i / 255) * (br / 100)) - 0.5) * (ct / 100) * 255 + 127.5;
  for (let i = 0; i < d.length; i += 4) { d[i] = lut[d[i]]; d[i + 1] = lut[d[i + 1]]; d[i + 2] = lut[d[i + 2]]; }
  ctx.putImageData(img, 0, 0);
}
