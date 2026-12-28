// The open pages, undo, the files behind them, and keeping work on this device.
import * as pdfjs from '../vendor/pdfjs/pdf.min.mjs';
import { LINE, PAD, drawItem, fontCss, isPlain } from './draw.js';

const V = new URL('../vendor/pdfjs/', import.meta.url).href;
pdfjs.GlobalWorkerOptions.workerSrc = `${V}pdf.worker.min.mjs`;

export const $ = (s, r = document) => r.querySelector(s);
export const $$ = (s, r = document) => [...r.querySelectorAll(s)];
export const uid = () => crypto.randomUUID();
export const plural = (n, w) => `${n.toLocaleString('en-US')} ${w}${n === 1 ? '' : 's'}`;

export const S = {
  pages: [], sel: new Set(), numbers: null,
  sources: new Map(), assets: new Map(), bitmaps: new Map(),
  meta: { title: '', author: '', subject: '' }, password: '',
};
S.sources.set('blank', { id: 'blank', kind: 'blank', name: 'Blank page' });

/* ---------- changes and undo ---------- */
const listeners = [];
export const onChange = (fn) => listeners.push(fn);
export const changed = (what = 'pages') => { listeners.forEach((fn) => fn(what)); if (what !== 'sel') keepSoon(); };
const past = [], future = [];
let lastKey = null;

/** Set new pages (or page numbers) as one undo step. Calls with the same key join one step. */
export function commit(next, key = null) {
  if (!key || key !== lastKey) { past.push({ pages: S.pages, numbers: S.numbers }); if (past.length > 200) past.shift(); }
  future.length = 0;
  lastKey = key;
  Object.assign(S, next);
  trimSelection();
  changed();
}
export const endStep = () => { lastKey = null; };
export const canUndo = () => past.length > 0;
export const canRedo = () => future.length > 0;
function step(from, to) {
  if (!from.length) return;
  to.push({ pages: S.pages, numbers: S.numbers });
  Object.assign(S, from.pop());
  lastKey = null;
  trimSelection();
  changed();
}
export const undo = () => step(past, future);
export const redo = () => step(future, past);
function trimSelection() {
  const ids = new Set(S.pages.map((p) => p.id));
  for (const id of S.sel) if (!ids.has(id)) S.sel.delete(id);
}
export function patchPages(ids, fn, key) {
  const set = ids instanceof Set ? ids : new Set([ids]);
  commit({ pages: S.pages.map((p) => (set.has(p.id) ? { ...p, ...fn(p) } : p)) }, key);
}
export const newPage = (src, n, size) => ({ id: uid(), src, n, w: size.w, h: size.h, rot: 0, crop: null, items: [], br: 100, ct: 100 });

/* ---------- messages ---------- */
export function toast(text, { error = false, action, run } = {}) {
  if (!error) $$('.toast:not(.error)').forEach((t) => t.remove());
  const el = document.createElement('div');
  el.className = error ? 'toast error' : 'toast';
  el.append(Object.assign(document.createElement('p'), { textContent: text }));
  if (action) { const b = Object.assign(document.createElement('button'), { textContent: action }); b.onclick = () => { run(); el.remove(); }; el.append(b); }
  const x = Object.assign(document.createElement('button'), { textContent: 'Close' });
  x.onclick = () => el.remove();
  el.append(x);
  $('#toasts').append(el);
  if (!error) setTimeout(() => el.remove(), action ? 15000 : 5000);
}

/* ---------- worker ---------- */
let worker, calls = new Map(), callNo = 0;
export class Cancelled extends Error {}
function startWorker() {
  worker = new Worker(new URL('./worker.js', import.meta.url), { type: 'module' });
  worker.onmessage = ({ data }) => {
    const c = calls.get(data.call);
    if (!c) return;
    if (data.progress) return c.progress?.(data.progress);
    calls.delete(data.call);
    if (data.error) c.reject(Object.assign(new Error(data.detail), { code: data.error })); else c.resolve(data.result);
  };
  worker.onerror = () => stopWorker(Object.assign(new Error('worker stopped'), { code: 'failed' }));
}
export function stopWorker(reason = new Cancelled()) {
  worker?.terminate();
  worker = null;
  const old = calls;
  calls = new Map();
  old.forEach((c) => c.reject(reason));
}
export function ask(action, args, progress) {
  if (!worker) startWorker();
  return new Promise((resolve, reject) => {
    const call = ++callNo;
    calls.set(call, { resolve, reject, progress });
    worker.postMessage({ call, action, args });
  });
}

/* ---------- opening files ---------- */
export const WHY = {
  damaged: 'is damaged, so it could not be opened. If you have another copy, try that one.',
  nopages: 'has no pages in it.',
  protection: 'uses a kind of protection this editor cannot open.',
  empty: 'is an empty file (0 bytes).',
  unknown: 'is not a PDF or a picture this browser can read.',
  failed: 'could not be opened. It may be too large for the memory this browser has.',
};

export async function addPdf(blob, name, { id = uid(), askPassword, repaired = false }) {
  let password, info;
  for (let wrong = false; ;) {
    try { info = await ask('open', { id, blob, password }); break; } catch (e) {
      if (e.code !== 'locked' && e.code !== 'badpassword') throw e;
      wrong = e.code === 'badpassword';
      password = await askPassword(name, wrong);
      if (password === null) return null;
    }
  }
  if (info.password !== undefined) password = info.password;
  let pdf;
  try {
    pdf = await pdfjs.getDocument({
      data: new Uint8Array(await blob.arrayBuffer()), password,
      cMapUrl: `${V}cmaps/`, cMapPacked: true, standardFontDataUrl: `${V}standard_fonts/`, wasmUrl: `${V}wasm/`, iccUrl: `${V}iccs/`,
    }).promise;
  } catch {
    if (repaired) throw Object.assign(new Error('unreadable'), { code: 'damaged' });
    // The worker could read it and PDF.js could not: write it out clean and use that copy.
    return addPdf(await ask('rewrite', { id }), name, { id, askPassword, repaired: true });
  }
  if (repaired) info.cut = true;
  S.sources.set(id, { id, kind: 'pdf', name, blob, password, pdf });
  return { id, info };
}

function exifTurn(buf) {
  try {
    const d = new DataView(buf);
    if (d.getUint16(0) !== 0xffd8) return 1;
    for (let o = 2; d.getUint16(o) !== 0xffda; o += 2 + d.getUint16(o + 2)) {
      if (d.getUint16(o) !== 0xffe1 || d.getUint32(o + 4) !== 0x45786966) continue;
      const t = o + 10, le = d.getUint16(t) === 0x4949, ifd = t + d.getUint32(t + 4, le);
      for (let i = 0; i < d.getUint16(ifd, le); i++) {
        if (d.getUint16(ifd + 2 + i * 12, le) === 0x112) return d.getUint16(ifd + 10 + i * 12, le);
      }
    }
  } catch { /* no readable EXIF */ }
  return 1;
}

/** A picture as a JPEG or PNG a PDF can hold, the right way up. JPEG and PNG bytes are kept as they are. */
export async function readPicture(file) {
  let bmp;
  try { bmp = await createImageBitmap(file); } catch { throw Object.assign(new Error('picture'), { code: 'unknown' }); }
  const head = await file.slice(0, 131072).arrayBuffer(), b = new Uint8Array(head);
  const jpg = b[0] === 0xff && b[1] === 0xd8, png = b[0] === 0x89 && b[1] === 0x50;
  const { width: w, height: h } = bmp;
  let blob = file;
  if ((!jpg && !png) || (jpg && exifTurn(head) !== 1)) {
    const c = new OffscreenCanvas(w, h);
    c.getContext('2d').drawImage(bmp, 0, 0);
    blob = await c.convertToBlob(jpg ? { type: 'image/jpeg', quality: 0.95 } : { type: 'image/png' });
  }
  bmp.close();
  return { blob, w, h };
}

export async function addPicturePage(file, id = uid()) {
  const { blob, w, h } = await readPicture(file);
  const [mw, mh] = w > h ? [842, 595] : [595, 842];
  const k = Math.min(0.75, mw / w, mh / h);
  S.sources.set(id, { id, kind: 'image', name: file.name, blob });
  return { id, size: { w: w * k, h: h * k } };
}

export async function addAsset(blob, id = uid()) {
  const b = await createImageBitmap(blob);
  const k = Math.min(1, 1600 / Math.max(b.width, b.height));
  S.bitmaps.set(id, k < 1 ? await createImageBitmap(blob, { resizeWidth: Math.round(b.width * k), resizeQuality: 'high' }) : b);
  S.assets.set(id, blob);
  return id;
}

/* ---------- text ---------- */
const ruler = document.createElement('canvas').getContext('2d');
/** Size a text item to its words, keeping its top left corner in place. */
export function fitText(it) {
  ruler.font = fontCss(it);
  const lines = it.text.split('\n');
  const w = Math.max(it.size / 2, ...lines.map((l) => ruler.measureText(l).width)) + PAD * 2;
  const h = lines.length * it.size * LINE + PAD * 2;
  const a = (it.angle * Math.PI) / 180, dx = (w - (it.w ?? w)) / 2, dy = (h - (it.h ?? h)) / 2;
  return { ...it, w, h, cx: it.cx + dx * Math.cos(a) - dy * Math.sin(a), cy: it.cy + dx * Math.sin(a) + dy * Math.cos(a) };
}

// shortcut: text outside the readers' built-in fonts (Hebrew, Arabic, emoji…) is saved as a sharp
// picture, not searchable text; embed a font with bidi support if search in those scripts matters.
async function picturePerText(it) {
  if (it.type !== 'text' || isPlain(it.text)) return it;
  const k = Math.min(4, 4000 / Math.max(it.w, it.h));
  const c = new OffscreenCanvas(Math.ceil(it.w * k), Math.ceil(it.h * k)), ctx = c.getContext('2d');
  ctx.scale(k, k);
  drawItem(ctx, { ...it, cx: it.w / 2, cy: it.h / 2, angle: 0, opacity: 1 });
  return { ...it, png: await c.convertToBlob({ type: 'image/png' }) };
}

/* ---------- saving ---------- */
export async function makeFile(files, asZip, progress) {
  const sources = {}, assets = {};
  const ready = [];
  for (const f of files) {
    const pages = [];
    for (const p of f.pages) {
      const { kind, blob, password } = S.sources.get(p.src);
      sources[p.src] = { kind, blob, password };
      for (const it of p.items) if (it.asset) assets[it.asset] = S.assets.get(it.asset);
      pages.push({ ...p, items: await Promise.all(p.items.map(picturePerText)) });
    }
    ready.push({ name: f.name, pages });
  }
  return ask('save', { files: ready, asZip, sources, assets, options: { meta: S.meta, numbers: S.numbers, password: S.password } }, progress);
}

/* ---------- keeping work on this device ---------- */
const DB = 'sk-pdf';
let dbp, stored = new Set(), timer, warned = false;
export const keeping = () => localStorage.getItem('keep') !== 'no';
function db() {
  dbp ||= new Promise((ok, no) => {
    const r = indexedDB.open(DB, 1);
    r.onupgradeneeded = () => { r.result.createObjectStore('files'); r.result.createObjectStore('work'); };
    r.onsuccess = () => ok(r.result);
    r.onerror = () => no(r.error);
  });
  return dbp;
}
async function tx(mode, fn) {
  const t = (await db()).transaction(['files', 'work'], mode);
  const out = fn(t.objectStore('files'), t.objectStore('work'));
  return new Promise((ok, no) => { t.oncomplete = () => ok(out?.result); t.onerror = t.onabort = () => no(t.error); });
}
export function keepSoon() {
  clearTimeout(timer);
  if (keeping()) timer = setTimeout(keep, 600);
}
async function keep() {
  if (!S.pages.length) return;
  const need = new Map();
  for (const p of S.pages) {
    const s = S.sources.get(p.src);
    if (s.blob) need.set(s.id, { kind: s.kind, name: s.name, blob: s.blob });
    for (const it of p.items) if (it.asset) need.set(it.asset, { kind: 'asset', blob: S.assets.get(it.asset) });
  }
  try {
    await tx('readwrite', (files, work) => {
      for (const id of stored) if (!need.has(id)) files.delete(id);
      for (const [id, v] of need) if (!stored.has(id)) files.put(v, id);
      work.put({ pages: S.pages, numbers: S.numbers, meta: S.meta, name: $('#name').value }, 'now');
    });
    stored = new Set(need.keys());
    document.body.dataset.kept = 'yes';
  } catch (e) {
    document.body.dataset.kept = 'no';
    if (!warned) toast('This work could not be kept on this device, so save before you close the page.', { error: true });
    warned = true;
  }
}
export async function forget() {
  clearTimeout(timer);
  stored = new Set();
  document.body.dataset.kept = 'no';
  try { await tx('readwrite', (f, w) => { f.clear(); w.clear(); }); } catch { /* storage is off in this browser */ }
}
export async function lastWork() {
  try { return await tx('readonly', (f, w) => w.get('now')); } catch { return undefined; }
}
export async function reopen(work, askPassword, progress) {
  const ids = await tx('readonly', (f) => f.getAllKeys());
  const missing = new Set();
  for (const id of ids) {
    const f = await tx('readonly', (s) => s.get(id));
    if (f.kind === 'asset') { await addAsset(f.blob, id); continue; }
    progress(`Opening ${f.name}`);
    if (f.kind === 'image') { S.sources.set(id, { id, kind: 'image', name: f.name, blob: f.blob }); continue; }
    if (!await addPdf(f.blob, f.name, { id, askPassword })) missing.add(id);
  }
  stored = new Set(ids);
  S.meta = work.meta;
  $('#name').value = work.name;
  commit({ pages: work.pages.filter((p) => S.sources.has(p.src) && !missing.has(p.src)), numbers: work.numbers });
  past.length = 0;
  changed();
}
export function startOver() {
  for (const s of S.sources.values()) s.pdf?.loadingTask.destroy();
  S.sources.clear();
  S.sources.set('blank', { id: 'blank', kind: 'blank', name: 'Blank page' });
  S.assets.clear(); S.bitmaps.clear(); S.sel.clear();
  S.meta = { title: '', author: '', subject: '' }; S.password = '';
  past.length = future.length = 0;
  Object.assign(S, { pages: [], numbers: null });
  stopWorker();
  changed();
  forget();
}
