// Reads and writes PDFs away from the page, so a large file never freezes it.
import * as L from '../vendor/pdf-lib.min.js';
import { FONTS, LINE, PAD, adjust, cropOf, inkPath, numberItem } from './draw.js';
import { zip } from './zip.js';

const docs = new Map(); // source id -> parsed document
const FONT_NAMES = {
  Helvetica: ['Helvetica', 'HelveticaBold', 'HelveticaOblique', 'HelveticaBoldOblique'],
  Times: ['TimesRoman', 'TimesRomanBold', 'TimesRomanItalic', 'TimesRomanBoldItalic'],
  Courier: ['Courier', 'CourierBold', 'CourierOblique', 'CourierBoldOblique'],
};
const bytesOf = async (blob) => new Uint8Array(await blob.arrayBuffer());
const fail = (code) => Object.assign(new Error(code), { code });

async function load(blob, password) {
  try {
    const d = await L.PDFDocument.load(await bytesOf(blob), { password, updateMetadata: false, parseSpeed: Infinity });
    d.getPageCount();
    return d;
  } catch (e) {
    const m = String(e.message);
    if (/password incorrect|needs password/i.test(m)) throw fail('badpassword');
    if (/encrypted/i.test(m)) throw fail('locked');
    if (/encrypt|security|crypt/i.test(m)) throw fail('protection');
    throw fail('damaged');
  }
}

function box(page) {
  const norm = (r) => ({ x1: Math.min(r.x, r.x + r.width), y1: Math.min(r.y, r.y + r.height), x2: Math.max(r.x, r.x + r.width), y2: Math.max(r.y, r.y + r.height) });
  let m = { x1: 0, y1: 0, x2: 612, y2: 792 };
  try { const b = norm(page.getMediaBox()); if (b.x2 > b.x1 && b.y2 > b.y1) m = b; } catch { /* readers assume Letter when the size is missing */ }
  try {
    const c = norm(page.getCropBox());
    const r = { x1: Math.max(m.x1, c.x1), y1: Math.max(m.y1, c.y1), x2: Math.min(m.x2, c.x2), y2: Math.min(m.y2, c.y2) };
    if (r.x2 > r.x1 && r.y2 > r.y1) m = r;
  } catch { /* no crop box: the whole page shows */ }
  let turn = 0;
  try { const a = page.getRotation().angle; if (a % 90 === 0) turn = ((a % 360) + 360) % 360; } catch { /* unreadable rotation counts as none */ }
  let unit = 1;
  const u = page.node.lookup(L.PDFName.of('UserUnit'));
  if (u instanceof L.PDFNumber && u.asNumber() > 0) unit = u.asNumber();
  return { ...m, turn, unit };
}

/** Matrix from base coordinates (points, y down) to the page's own coordinates. */
function matrix({ x1, y1, x2, y2, turn, unit }) {
  const s = 1 / unit;
  return turn === 90 ? [0, s, s, 0, x1, y1] : turn === 180 ? [-s, 0, 0, s, x2, y1] : turn === 270 ? [0, -s, -s, 0, x2, y2] : [s, 0, 0, -s, x1, y2];
}

async function open({ id, blob, password }) {
  let doc, restricted = false;
  try {
    doc = await load(blob, password);
  } catch (e) {
    if (e.code !== 'locked') throw e;
    // Many files only restrict printing or copying and open with an empty password.
    try { doc = await load(blob, ''); restricted = true; password = ''; } catch (e2) { throw e2.code === 'badpassword' ? fail('locked') : e2; }
  }
  const pages = doc.getPages().map((p) => {
    const b = box(p), w = (b.x2 - b.x1) * b.unit, h = (b.y2 - b.y1) * b.unit;
    return b.turn % 180 ? { w: h, h: w } : { w, h };
  });
  if (!pages.length) throw fail('nopages');
  const meta = {};
  for (const [k, f] of [['title', 'getTitle'], ['author', 'getAuthor'], ['subject', 'getSubject']]) {
    try { meta[k] = doc[f]() || ''; } catch { meta[k] = ''; }
  }
  const tail = await blob.slice(-2048).text();
  let fields = false;
  try { fields = doc.catalog.has(L.PDFName.of('AcroForm')) && doc.getForm().getFields().length > 0; } catch { /* unreadable form */ }
  if (fields) {
    // Copied pages lose their form, so write the answers into the page itself.
    try { doc.getForm().flatten(); } catch { doc = await load(blob, password); }
  }
  docs.set(id, doc);
  return { pages, meta, restricted, password, fields, cut: !tail.includes('%%EOF') };
}

async function build({ pages, sources, assets, options }, progress) {
  const out = await L.PDFDocument.create();
  const fonts = new Map(), embeds = new Map();
  const total = pages.length;

  progress('Copying pages');
  // One copy call per document keeps shared fonts and pictures shared. The nth
  // repeat of a page goes in a later call, because one call would return the same page twice.
  const copied = new Array(total);
  const seen = new Map(), rounds = new Map();
  pages.forEach((p, i) => {
    if (sources[p.src].kind !== 'pdf') return;
    const key = `${p.src}/${p.n}`, k = seen.get(key) || 0;
    seen.set(key, k + 1);
    const r = `${p.src}/${k}`;
    if (!rounds.has(r)) rounds.set(r, []);
    rounds.get(r).push(i);
  });
  for (const idx of rounds.values()) {
    const id = pages[idx[0]].src;
    if (!docs.has(id)) await open({ id, ...sources[id] });
    const got = await out.copyPages(docs.get(id), idx.map((i) => pages[i].n));
    idx.forEach((i, j) => { copied[i] = got[j]; });
  }

  const embed = async (key, blob) => {
    if (!embeds.has(key)) {
      const b = await bytesOf(blob);
      embeds.set(key, b[0] === 0x89 ? await out.embedPng(b) : await out.embedJpg(b));
    }
    return embeds.get(key);
  };
  const font = async (it) => {
    const name = FONT_NAMES[it.font][(it.bold ? 1 : 0) + (it.italic ? 2 : 0)];
    if (!fonts.has(name)) fonts.set(name, await out.embedFont(L.StandardFonts[name]));
    return fonts.get(name);
  };

  for (let i = 0; i < total; i++) {
    const p = pages[i], src = sources[p.src];
    let page, b;
    if (src.kind === 'pdf') {
      page = out.addPage(copied[i]);
      b = box(page);
    } else {
      page = out.addPage([p.w, p.h]);
      b = { x1: 0, y1: 0, x2: p.w, y2: p.h, turn: 0, unit: 1 };
      if (src.kind === 'image') {
        const plain = p.br === 100 && p.ct === 100;
        const key = plain ? p.src : `${p.src}/${p.br}/${p.ct}`;
        const pic = await embed(key, plain || embeds.has(key) ? src.blob : await adjusted(src.blob, p.br, p.ct));
        page.drawImage(pic, { x: 0, y: 0, width: p.w, height: p.h });
      }
    }
    const m = matrix(b);
    const items = options.numbers ? [...p.items, numberItem(p, i, total, options.numbers)] : p.items;
    for (const it of items) await paint(page, it, m, font, embed, assets);
    if (p.crop) {
      const c = cropOf(p);
      const pt = (x, y) => [m[0] * x + m[2] * y + m[4], m[1] * x + m[3] * y + m[5]];
      const [ax, ay] = pt(c.x, c.y), [bx, by] = pt(c.x + c.w, c.y + c.h);
      page.setCropBox(Math.min(ax, bx), Math.min(ay, by), Math.abs(ax - bx), Math.abs(ay - by));
    }
    if (p.rot || b.turn) page.setRotation(L.degrees((b.turn + p.rot) % 360));
    if (i % 20 === 0) progress(`Writing page ${i + 1} of ${total}`);
  }

  const { title, author, subject } = options.meta;
  if (title) out.setTitle(title);
  if (author) out.setAuthor(author);
  if (subject) out.setSubject(subject);
  out.setCreator('Visual PDF Editor');
  if (options.password) out.encrypt({ userPassword: options.password, ownerPassword: options.password });
  progress('Finishing the file');
  return out.save({ objectsPerTick: Infinity });
}

async function adjusted(blob, br, ct) {
  const bmp = await createImageBitmap(blob);
  const c = new OffscreenCanvas(bmp.width, bmp.height), ctx = c.getContext('2d');
  ctx.fillStyle = '#fff';
  ctx.fillRect(0, 0, c.width, c.height);
  ctx.drawImage(bmp, 0, 0);
  bmp.close();
  adjust(ctx, c.width, c.height, br, ct);
  return c.convertToBlob({ type: 'image/jpeg', quality: 0.92 });
}

async function paint(page, it, m, font, embed, assets) {
  const a = (it.angle * Math.PI) / 180, cos = Math.cos(a), sin = Math.sin(a);
  const hex = L.rgb(...[1, 3, 5].map((i) => parseInt((it.color || '#000000').slice(i, i + 2), 16) / 255));
  const f = it.type === 'text' && !it.png ? await font(it) : null;
  const pic = it.type === 'image' ? await embed(it.asset, assets[it.asset]) : it.png ? await embed(it.png, it.png) : null;
  page.pushOperators(
    L.pushGraphicsState(),
    L.concatTransformationMatrix(...m),
    // Centre of the item, turned, with y pointing up again for the drawing calls below.
    L.concatTransformationMatrix(cos, sin, sin, -cos, it.cx, it.cy),
    L.setLineJoin(L.LineJoinStyle.Round),
  );
  const w = it.w, h = it.h, x = -w / 2, y = -h / 2, opacity = it.opacity ?? 1;
  if (it.type === 'mark') {
    page.drawRectangle({ x, y, width: w, height: h, color: hex, opacity, blendMode: L.BlendMode.Multiply });
  } else if (it.type === 'ink') {
    page.drawSvgPath(inkPath(it), { x: 0, y: 0, borderColor: hex, borderWidth: it.width, borderOpacity: opacity, borderLineCap: L.LineCapStyle.Round });
  } else if (pic) {
    page.drawImage(pic, { x, y, width: w, height: h, opacity });
  } else if (it.type === 'text') {
    if (it.back) page.drawRectangle({ x, y, width: w, height: h, color: L.rgb(1, 1, 1), opacity });
    if (it.border) {
      const t = it.size / 10;
      page.drawRectangle({ x: x + t / 2, y: y + t / 2, width: w - t, height: h - t, borderColor: hex, borderWidth: t, borderOpacity: opacity });
    }
    it.text.split('\n').forEach((line, i) => {
      if (!line) return;
      const tw = f.widthOfTextAtSize(line, it.size);
      const lx = it.align === 'center' ? -tw / 2 : it.align === 'right' ? w / 2 - PAD - tw : x + PAD;
      page.drawText(line, { x: lx, y: h / 2 - PAD - it.size * (FONTS[it.font].base + i * LINE), size: it.size, font: f, color: hex, opacity });
    });
  }
  page.pushOperators(L.popGraphicsState());
}

const actions = {
  open,
  rewrite: async ({ id }) => new Blob([await docs.get(id).save()], { type: 'application/pdf' }),
  async save({ files, asZip, ...job }, progress) {
    const done = [];
    for (const [i, f] of files.entries()) {
      const say = files.length > 1 ? (t) => progress(`File ${i + 1} of ${files.length}: ${t}`) : progress;
      done.push({ name: f.name, bytes: await build({ ...job, pages: f.pages }, say) });
    }
    return asZip ? zip(done) : new Blob([done[0].bytes], { type: 'application/pdf' });
  },
};

self.onmessage = async ({ data: { call, action, args } }) => {
  try {
    const result = await actions[action](args, (text) => self.postMessage({ call, progress: text }));
    self.postMessage({ call, result });
  } catch (e) {
    self.postMessage({ call, error: e.code || 'failed', detail: String(e.message || e) });
  }
};
