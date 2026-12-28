// One page on screen: a picture of the page with this editor's additions drawn over it.
import { adjust, cropOf, drawItem, viewSize } from './draw.js';
import { S } from './state.js';

const MAX_PIXELS = 16e6; // the largest canvas phones accept

async function renderBase(p, scale) {
  scale = Math.min(scale, Math.sqrt(MAX_PIXELS / (p.w * p.h)));
  const c = document.createElement('canvas');
  c.width = Math.max(1, Math.round(p.w * scale));
  c.height = Math.max(1, Math.round(p.h * scale));
  const src = S.sources.get(p.src), ctx = c.getContext('2d');
  if (src.kind === 'pdf') {
    const page = await src.pdf.getPage(p.n + 1);
    await page.render({ canvas: c, viewport: page.getViewport({ scale }) }).promise;
    page.cleanup();
  } else {
    ctx.fillStyle = '#fff';
    ctx.fillRect(0, 0, c.width, c.height);
    if (src.kind === 'image') {
      const b = await createImageBitmap(src.blob, { resizeWidth: c.width, resizeHeight: c.height, resizeQuality: 'high' });
      ctx.drawImage(b, 0, 0);
      b.close();
      adjust(ctx, c.width, c.height, p.br, p.ct);
    }
  }
  return c;
}

export class Sheet {
  constructor() {
    this.el = document.createElement('div');
    this.el.className = 'sheet';
    this.inner = document.createElement('div');
    this.canvas = document.createElement('canvas');
    this.inner.append(this.canvas);
    this.el.append(this.inner);
  }

  layout(p, scale) {
    const v = viewSize(p), c = cropOf(p), s = this.inner.style;
    this.el.style.width = `${v.w * scale}px`;
    this.el.style.height = `${v.h * scale}px`;
    s.width = `${p.w * scale}px`;
    s.height = `${p.h * scale}px`;
    const m = p.rot === 90 ? `0,1,-1,0,${c.h * scale},0` : p.rot === 180 ? `-1,0,0,-1,${c.w * scale},${c.h * scale}` : p.rot === 270 ? `0,-1,1,0,0,${c.w * scale}` : '1,0,0,1,0,0';
    s.transform = `matrix(${m}) translate(${-c.x * scale}px,${-c.y * scale}px)`;
    // Clip the page, not the wrapper, so the editor's handles can hang over the edge.
    this.canvas.style.clipPath = p.crop ? `inset(${c.y * scale}px ${(p.w - c.x - c.w) * scale}px ${(p.h - c.y - c.h) * scale}px ${c.x * scale}px)` : '';
    this.scale = scale;
  }

  async render(p) {
    const px = this.scale * Math.min(devicePixelRatio || 1, 2);
    const key = [p.src, p.n, p.br, p.ct, px.toFixed(3)].join('/');
    if (this.key === key) return;
    this.key = key;
    this.el.classList.remove('failed');
    try {
      const base = await renderBase(p, px);
      if (this.key !== key) return;
      this.base = base;
    } catch (e) {
      if (this.key !== key) return;
      console.error(e);
      this.el.classList.add('failed');
    }
  }

  compose(p, items) {
    if (!this.base) return;
    const c = this.canvas, b = this.base;
    c.width = b.width;
    c.height = b.height;
    const ctx = c.getContext('2d');
    ctx.drawImage(b, 0, 0);
    ctx.scale(b.width / p.w, b.height / p.h);
    for (const it of items) drawItem(ctx, it, S.bitmaps);
  }

  release() {
    this.key = this.base = null;
    this.canvas.width = this.canvas.height = 0;
  }
}
