// One page at a time: text, highlight, drawing, pictures, signature, stamps, crop.
import { numberItem, rectToBase, toBase, toView, viewSize } from './draw.js';
import { $, $$, S, addAsset, endStep, fitText, patchPages, plural, readPicture, toast, uid, WHY } from './state.js';
import { Sheet } from './sheet.js';

const stage = $('#stage'), panel = $('#panel'), selbox = $('#selbox');
const sheet = new Sheet();
sheet.el.id = 'paper';
sheet.inner.append(selbox);
stage.append(sheet.el);

const E = { id: null, tool: 'select', item: null, zoom: 1, live: null, gesture: 0 };
const OPT = {
  text: { font: 'Helvetica', size: 18, bold: false, italic: false, align: 'left', color: '#14302b', back: false, opacity: 1 },
  mark: { color: '#ffe14d', opacity: 1 },
  ink: { color: '#1d3fa8', width: 2.5, opacity: 1 },
};
const HINTS = {
  select: 'Click something you added to move, resize or turn it.',
  text: 'Click the page where the text should start.',
  mark: 'Drag across the words to highlight.',
  ink: 'Draw on the page.',
  crop: 'Drag a box around the part to keep. The rest is hidden, not erased.',
};
const page = () => S.pages.find((p) => p.id === E.id);
const item = () => page()?.items.find((it) => it.id === E.item);
/** The page as shown: while cropping, all of it. */
const shown = () => { const p = page(); return E.tool === 'crop' ? { ...p, crop: null } : p; };
export const editing = () => E.id;

/* ---------- opening and closing ---------- */
export function openEditor(id) {
  dropEmpty();
  if (!E.id) document.body.dataset.mode = 'edit';
  Object.assign(E, { id, item: null, live: null });
  if (E.tool === 'crop') E.tool = 'select';
  endStep();
  refresh();
  stage.scrollTo(0, 0);
  if (!$('#edit').contains(document.activeElement)) $('#back').focus();
}
export function closeEditor() {
  dropEmpty();
  E.id = E.item = null;
  E.tool = 'select';
  document.body.dataset.mode = 'pages';
  sheet.release();
}
export function turnPage(d) {
  const next = S.pages[S.pages.findIndex((p) => p.id === E.id) + d];
  if (next) openEditor(next.id);
}
/** Text left empty would be an invisible thing on the page. */
function dropEmpty() {
  const it = item();
  if (it?.type === 'text' && !it.text.trim()) patchPages(E.id, (p) => ({ items: p.items.filter((x) => x !== it) }), `text${it.id}`);
}

/* ---------- drawing the page ---------- */
let frame = 0;
export function refresh() {
  if (!E.id) return;
  if (!page()) { if (S.pages.length) return openEditor(S.pages[0].id); return closeEditor(); }
  const p = shown(), i = S.pages.findIndex((x) => x.id === E.id), v = viewSize(p);
  if (E.item && !item()) E.item = null;
  const room = Math.max(stage.clientWidth, 200) - (innerWidth > 820 ? 48 : 24), tall = Math.max(stage.clientHeight, 200) - (innerWidth > 820 ? 48 : 24);
  const fit = Math.min(room / v.w, tall / v.h, 3);
  sheet.layout(p, fit * E.zoom);
  $('#where').textContent = `Page ${i + 1} of ${S.pages.length}`;
  $('#prev').disabled = i === 0;
  $('#next').disabled = i === S.pages.length - 1;
  $('#zoomnow').textContent = `${Math.round(E.zoom * 100)}%`;
  sheet.el.dataset.tool = E.tool;
  for (const b of $$('#tools [data-tool]')) b.setAttribute('aria-pressed', b.dataset.tool === E.tool);
  paint();
  sheet.render(p).then(paint);
  fillPanel();
}
function paint() {
  cancelAnimationFrame(frame);
  frame = requestAnimationFrame(() => {
    const p = page();
    if (!p) return;
    const extra = [];
    if (S.numbers) extra.push(numberItem(p, S.pages.indexOf(p), S.pages.length, S.numbers));
    if (E.live && E.live.type !== 'crop') extra.push(E.live);
    sheet.compose(p, [...p.items, ...extra]);
    if (E.tool === 'crop') shade(E.live?.type === 'crop' ? E.live : p.crop);
    placeBox();
  });
}
function shade(c) {
  if (!c) return;
  const ctx = sheet.canvas.getContext('2d'), p = page();
  ctx.fillStyle = 'rgba(16,38,31,.6)';
  ctx.beginPath();
  ctx.rect(0, 0, p.w, p.h);
  ctx.rect(c.x, c.y, c.w, c.h);
  ctx.fill('evenodd');
}
function placeBox() {
  const it = item(), k = sheet.scale;
  selbox.hidden = !it;
  if (!it) return;
  Object.assign(selbox.style, { left: `${(it.cx - it.w / 2) * k}px`, top: `${(it.cy - it.h / 2) * k}px`, width: `${it.w * k}px`, height: `${it.h * k}px`, transform: `rotate(${it.angle}deg)` });
}

/* ---------- pointer ---------- */
function where(e) {
  const r = sheet.el.getBoundingClientRect();
  return toBase(shown(), (e.clientX - r.left) / sheet.scale, (e.clientY - r.top) / sheet.scale);
}
function local(it, pt) {
  const a = (-it.angle * Math.PI) / 180, x = pt.x - it.cx, y = pt.y - it.cy;
  return { x: x * Math.cos(a) - y * Math.sin(a), y: x * Math.sin(a) + y * Math.cos(a) };
}
function hit(pt) {
  const slack = 5 / sheet.scale;
  return page().items.findLast((it) => { const l = local(it, pt); return Math.abs(l.x) <= it.w / 2 + slack && Math.abs(l.y) <= it.h / 2 + slack; });
}
function setItem(next, key) {
  patchPages(E.id, (p) => ({ items: p.items.map((it) => (it.id === next.id ? next : it)) }), key);
}
function add(it, { keepTool = false } = {}) {
  it = { id: uid(), angle: -page().rot, opacity: 1, ...it };
  patchPages(E.id, (p) => ({ items: [...p.items, it] }), it.type === 'text' ? `text${it.id}` : null);
  if (!keepTool) { E.tool = 'select'; E.item = it.id; }
  refresh();
  return it;
}
function drag(e, move, done) {
  e.preventDefault();
  sheet.el.setPointerCapture(e.pointerId);
  const m = (ev) => move(ev);
  const end = (ev) => {
    sheet.el.removeEventListener('pointermove', m);
    sheet.el.removeEventListener('lostpointercapture', end);
    done?.(ev);
    endStep();
  };
  sheet.el.addEventListener('pointermove', m);
  sheet.el.addEventListener('lostpointercapture', end);
}
function choose(id) {
  if (E.item !== id) dropEmpty();
  E.item = id;
  refresh();
}
function startMove(e, it) {
  const a = where(e), key = `move${++E.gesture}`;
  drag(e, (ev) => {
    const b = where(ev);
    setItem({ ...it, cx: clamp(it.cx + b.x - a.x, 0, page().w), cy: clamp(it.cy + b.y - a.y, 0, page().h) }, key);
  });
}
const clamp = (n, a, b) => Math.max(a, Math.min(b, n));

sheet.el.addEventListener('pointerdown', (e) => {
  if (e.button || e.target.closest('#selbox')) return;
  const pt = where(e);
  if (E.tool === 'select') {
    const it = hit(pt);
    choose(it?.id ?? null);
    if (it && e.pointerType !== 'touch') startMove(e, it);
  } else if (E.tool === 'text') {
    e.preventDefault();
    const it = hit(pt);
    if (it?.type === 'text') { E.tool = 'select'; choose(it.id); return focusText(); }
    const p = page(), t = fitText({ type: 'text', text: '', ...OPT.text, angle: -p.rot, cx: 0, cy: 0 });
    const v = toView(p, pt.x, pt.y), c = toBase(p, v.x + t.w / 2, v.y);
    add({ ...t, cx: c.x, cy: c.y });
    focusText();
  } else if (E.tool === 'mark' || E.tool === 'crop') {
    const key = E.tool;
    let r = null;
    drag(e, (ev) => {
      const q = where(ev), p = page();
      const x1 = clamp(Math.min(pt.x, q.x), 0, p.w), y1 = clamp(Math.min(pt.y, q.y), 0, p.h);
      const x2 = clamp(Math.max(pt.x, q.x), 0, p.w), y2 = clamp(Math.max(pt.y, q.y), 0, p.h);
      r = { x: x1, y: y1, w: x2 - x1, h: y2 - y1 };
      E.live = key === 'crop' ? { type: 'crop', ...r } : { type: 'mark', ...OPT.mark, angle: 0, cx: x1 + r.w / 2, cy: y1 + r.h / 2, w: r.w, h: r.h };
      paint();
    }, () => {
      const live = E.live;
      E.live = null;
      if (!r || r.w < 4 || r.h < 4) return paint();
      if (key === 'crop') { patchPages(E.id, () => ({ crop: r })); refresh(); } else add(live, { keepTool: true });
    });
  } else if (E.tool === 'ink') {
    const pts = [pt];
    const show = () => { E.live = inkItem([pts], OPT.ink); paint(); };
    show();
    drag(e, (ev) => {
      for (const c of ev.getCoalescedEvents?.() ?? [ev]) {
        const q = where(c), last = pts[pts.length - 1];
        if (Math.hypot(q.x - last.x, q.y - last.y) > 0.8) pts.push(q);
      }
      show();
    }, () => { const live = E.live; E.live = null; add(live, { keepTool: true }); });
  }
});

/** Strokes in points become one item whose lines are stored as fractions of its box. */
function inkItem(strokes, opt) {
  const all = strokes.flat(), xs = all.map((p) => p.x), ys = all.map((p) => p.y);
  const x = xs.reduce((a, b) => Math.min(a, b)), y = ys.reduce((a, b) => Math.min(a, b));
  const w = Math.max(1, xs.reduce((a, b) => Math.max(a, b)) - x), h = Math.max(1, ys.reduce((a, b) => Math.max(a, b)) - y);
  return { type: 'ink', ...opt, angle: 0, cx: x + w / 2, cy: y + h / 2, w, h, strokes: strokes.map((s) => s.map((p) => [(p.x - x) / w, (p.y - y) / h])) };
}

selbox.addEventListener('pointerdown', (e) => {
  if (e.button) return;
  const it = item(), key = `shape${++E.gesture}`, grip = e.target.dataset.grip;
  if (!grip) return startMove(e, it);
  const rad = (it.angle * Math.PI) / 180, cos = Math.cos(rad), sin = Math.sin(rad);
  if (grip === 'turn') {
    return drag(e, (ev) => {
      const q = where(ev);
      let a = (Math.atan2(q.y - it.cy, q.x - it.cx) * 180) / Math.PI + 90;
      const step = ev.shiftKey ? 15 : 90, near = Math.round(a / step) * step;
      if (ev.shiftKey || Math.abs(a - near) < 4) a = near;
      setItem({ ...it, angle: Math.round(a) }, key);
    });
  }
  const fixed = { x: it.cx - (it.w / 2) * cos + (it.h / 2) * sin, y: it.cy - (it.w / 2) * sin - (it.h / 2) * cos };
  drag(e, (ev) => {
    const q = where(ev), x = q.x - fixed.x, y = q.y - fixed.y;
    let w = Math.max(6, x * cos + y * sin), h = Math.max(6, -x * sin + y * cos), next = { ...it };
    if (it.type !== 'mark') {
      const k = clamp(Math.max(w / it.w, h / it.h), 0.05, 40);
      w = it.w * k; h = it.h * k;
      if (it.type === 'text') next = fitText({ ...it, size: clamp(Math.round(it.size * k), 4, 400) });
    }
    if (it.type !== 'text') Object.assign(next, { w, h, cx: fixed.x + (w / 2) * cos - (h / 2) * sin, cy: fixed.y + (w / 2) * sin + (h / 2) * cos });
    setItem(next, key);
  });
});
selbox.addEventListener('dblclick', () => { if (item()?.type === 'text') focusText(); });

/* ---------- the panel ---------- */
const words = $('#words');
function focusText() { words.focus(); words.select(); }
const kind = () => item()?.type ?? ({ text: 'text', mark: 'mark', ink: 'ink' })[E.tool];

function fillPanel() {
  const it = item(), k = kind(), o = it ?? OPT[k], p = page();
  panel.dataset.kind = k || 'none';
  $('#hint').textContent = it ? '' : HINTS[E.tool];
  for (const el of $$('[data-for]', panel)) {
    const f = el.dataset.for.split(' ');
    el.hidden = !(f.includes(k) || (it && f.includes('item')) || f.includes(`tool-${E.tool}`) || (!it && !['crop'].includes(E.tool) && f.includes('page')) || (f.includes('picturepage') && !it && S.sources.get(p.src).kind === 'image'));
  }
  if (o) {
    for (const el of $$('[data-f]', panel)) {
      const v = o[el.dataset.f];
      if (el === document.activeElement && el.type !== 'range') continue;
      if (el.tagName === 'BUTTON') el.setAttribute('aria-pressed', el.dataset.v ? v === el.dataset.v : !!v);
      else if (el.type === 'checkbox') el.checked = !!v;
      else if (v !== undefined) el.value = el.type === 'color' ? v : typeof v === 'number' ? Math.round(v * 100) / 100 : v;
    }
  }
  if (it && document.activeElement !== $('#angle')) $('#angle').value = ((((it.angle + p.rot) % 360) + 540) % 360) - 180;
  $('#br').value = p.br;
  $('#ct').value = p.ct;
  $('#uncrop').disabled = !p.crop;
  const others = S.sel.size > 1 && S.sel.has(p.id) ? S.sel.size : 0;
  $('#tosel').hidden = !others;
  $('#tosel').textContent = `Copy to the ${others} selected pages`;
  $('#toall').disabled = S.pages.length < 2;
  const ul = $('#things');
  ul.replaceChildren(...p.items.map((x) => {
    const li = document.createElement('li'), b = document.createElement('button');
    b.type = 'button';
    b.textContent = { text: `Text: ${x.text?.split('\n')[0].slice(0, 28)}`, mark: 'Highlight', ink: x.name || 'Drawing', image: 'Picture' }[x.type];
    b.setAttribute('aria-pressed', x.id === E.item);
    b.dataset.id = x.id;
    li.append(b);
    return li;
  }));
  $('#nothings').hidden = p.items.length > 0;
}
$('#things').addEventListener('click', (e) => {
  const id = e.target.dataset.id;
  if (!id) return;
  E.tool = 'select';
  choose(id);
  $(`#things [data-id="${id}"]`)?.focus();
});

function setField(f, v, key) {
  const it = item();
  if (!it) { Object.assign(OPT[kind()], { [f]: v }); return fillPanel(); }
  const next = { ...it, [f]: v };
  if (OPT[it.type] && f in OPT[it.type] && !it.border && it.name !== 'Signature') OPT[it.type][f] = v;
  setItem(it.type === 'text' ? fitText(next) : next, key);
}
panel.addEventListener('input', (e) => {
  const f = e.target.dataset.f;
  if (!f) return;
  let v = e.target.type === 'checkbox' ? e.target.checked : e.target.value;
  if (e.target.type === 'number' || e.target.type === 'range') {
    if (v === '') return;
    v = clamp(Number(v), Number(e.target.min), Number(e.target.max));
  }
  setField(f, v, f === 'text' ? `text${E.item}` : `${f}${E.item}`);
});
panel.addEventListener('change', (e) => { if (e.target !== words) endStep(); });
panel.addEventListener('click', (e) => {
  const b = e.target.closest('button');
  if (!b) return;
  if (b.dataset.f) setField(b.dataset.f, b.dataset.v ?? !(item() ?? OPT.text)[b.dataset.f]);
  if (b.dataset.at) snap(b.dataset.at);
});
$('#angle').addEventListener('input', (e) => {
  const v = Number(e.target.value);
  if (e.target.value !== '' && Number.isFinite(v)) setItem({ ...item(), angle: clamp(v, -360, 360) - page().rot }, `angle${E.item}`);
});
for (const f of ['br', 'ct']) $(`#${f}`).addEventListener('input', (e) => patchPages(E.id, () => ({ [f]: Number(e.target.value) }), f + E.id));
$('#uncrop').onclick = () => patchPages(E.id, () => ({ crop: null }));

function snap(at) {
  const p = page(), it = item(), v = viewSize(p), m = 24;
  const a = ((it.angle + p.rot) * Math.PI) / 180;
  const bw = Math.abs(it.w * Math.cos(a)) + Math.abs(it.h * Math.sin(a)), bh = Math.abs(it.w * Math.sin(a)) + Math.abs(it.h * Math.cos(a));
  const x = { l: m + bw / 2, c: v.w / 2, r: v.w - m - bw / 2 }[at[1]], y = { t: m + bh / 2, c: v.h / 2, b: v.h - m - bh / 2 }[at[0]];
  const c = toBase(p, x, y);
  setItem({ ...it, cx: c.x, cy: c.y });
}
function removeItem() { const id = E.item; E.item = null; patchPages(E.id, (p) => ({ items: p.items.filter((x) => x.id !== id) })); }
function copyItem() {
  const it = { ...item(), id: uid() };
  it.cx += 14; it.cy += 14;
  patchPages(E.id, (p) => ({ items: [...p.items, it] }));
  choose(it.id);
}
$('#removeitem').onclick = removeItem;
$('#copyitem').onclick = copyItem;
function spread(ids) {
  const p = page(), it = item(), v = viewSize(p), at = toView(p, it.cx, it.cy);
  const to = new Set(ids.filter((id) => id !== p.id));
  patchPages(to, (q) => {
    const w = viewSize(q), c = toBase(q, (at.x / v.w) * w.w, (at.y / v.h) * w.h);
    return { items: [...q.items, { ...it, id: uid(), cx: c.x, cy: c.y, angle: it.angle + p.rot - q.rot }] };
  });
  toast(`Copied to ${plural(to.size, 'other page')}.`);
}
$('#toall').onclick = () => spread(S.pages.map((p) => p.id));
$('#tosel').onclick = () => spread([...S.sel]);

/* ---------- tools ---------- */
export function setTool(t) {
  dropEmpty();
  E.tool = t;
  E.item = null;
  refresh();
}
$('#tools').addEventListener('click', (e) => { const t = e.target.closest('[data-tool]')?.dataset.tool; if (t) setTool(t); });
$('#back').onclick = closeEditor;
$('#prev').onclick = () => turnPage(-1);
$('#next').onclick = () => turnPage(1);
$('#zoomin').onclick = () => { E.zoom = Math.min(4, E.zoom + 0.25); refresh(); };
$('#zoomout').onclick = () => { E.zoom = Math.max(0.5, E.zoom - 0.25); refresh(); };
$('#turnright').onclick = () => patchPages(E.id, (p) => ({ rot: (p.rot + 90) % 360 }));
new ResizeObserver(() => refresh()).observe(stage);

const picker = $('#picture');
$('#addpicture').onclick = () => picker.click();
picker.onchange = async () => {
  const f = picker.files[0];
  picker.value = '';
  if (!f) return;
  try {
    const { blob, w, h } = await readPicture(f), asset = await addAsset(blob), p = page(), v = viewSize(p);
    const k = Math.min(1, (v.w * 0.5) / w, (v.h * 0.5) / h), c = toBase(p, v.w / 2, v.h / 2);
    add({ type: 'image', asset, w: w * k, h: h * k, cx: c.x, cy: c.y });
  } catch (e) { toast(`${f.name} ${WHY[e.code] || WHY.failed}`, { error: true }); }
};

$('#stamps').addEventListener('click', (e) => {
  const b = e.target.closest('[data-stamp]');
  if (!b) return;
  $('#stamps').hidePopover();
  const p = page(), v = viewSize(p), c = toBase(p, v.w / 2, v.h / 2);
  const size = Math.round(Math.min(v.w, v.h) / 11);
  add({ ...fitText({ ...OPT.text, type: 'text', text: b.dataset.stamp, color: b.dataset.color, size, bold: true, italic: false, back: false, align: 'center', border: true, opacity: 0.75, angle: -20 - p.rot, cx: c.x, cy: c.y }) });
});

/* ---------- signature ---------- */
const dlg = $('#sign'), pad = $('#pad'), pen = pad.getContext('2d');
let strokes = [];
const inkColor = () => $('[name=ink]:checked', dlg).value;
function drawPad() {
  pen.clearRect(0, 0, pad.width, pad.height);
  pen.strokeStyle = inkColor();
  pen.lineWidth = 5;
  pen.lineCap = pen.lineJoin = 'round';
  for (const s of strokes) { pen.beginPath(); s.forEach((q, i) => pen[i ? 'lineTo' : 'moveTo'](q.x, q.y)); if (s.length === 1) pen.lineTo(s[0].x, s[0].y); pen.stroke(); }
  $('#place').disabled = !strokes.length;
}
$('#signature').onclick = () => { dlg.showModal(); drawPad(); };
$('#wipe').onclick = () => { strokes = []; drawPad(); };
dlg.addEventListener('change', drawPad);
pad.addEventListener('pointerdown', (e) => {
  if (e.button) return;
  e.preventDefault();
  pad.setPointerCapture(e.pointerId);
  const at = (ev) => { const r = pad.getBoundingClientRect(); return { x: ((ev.clientX - r.left) * pad.width) / r.width, y: ((ev.clientY - r.top) * pad.height) / r.height }; };
  const s = [at(e)];
  strokes.push(s);
  const move = (ev) => { for (const c of ev.getCoalescedEvents?.() ?? [ev]) s.push(at(c)); drawPad(); };
  pad.addEventListener('pointermove', move);
  pad.addEventListener('lostpointercapture', () => pad.removeEventListener('pointermove', move), { once: true });
  drawPad();
});
$('#place').onclick = () => {
  const p = page(), v = viewSize(p), c = toBase(p, v.w / 2, v.h * 0.75), it = inkItem(strokes, { color: inkColor(), width: 1.6, opacity: 1 });
  const k = Math.min((v.w * 0.35) / it.w, (v.h * 0.12) / it.h);
  dlg.close();
  add({ ...it, name: 'Signature', w: it.w * k, h: it.h * k, cx: c.x, cy: c.y, angle: -p.rot });
};

/** Keys while editing a page. Returns true when used. */
export function editorKey(e) {
  const it = item(), arrow = { ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, -1], ArrowDown: [0, 1] }[e.key];
  if (e.key === 'Escape') {
    if (it) choose(null); else if (E.tool !== 'select') setTool('select'); else closeEditor();
    return true;
  }
  if (it && (e.key === 'Delete' || e.key === 'Backspace')) { removeItem(); return true; }
  if (it && (e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'd') { copyItem(); return true; }
  if (it && arrow) {
    const p = page(), d = e.shiftKey ? 10 : 1, v = toView(p, it.cx, it.cy), c = toBase(p, v.x + arrow[0] * d, v.y + arrow[1] * d);
    setItem({ ...it, cx: c.x, cy: c.y }, `nudge${it.id}`);
    return true;
  }
  if (!it && arrow && arrow[0]) { turnPage(arrow[0]); return true; }
  return false;
}

/** Cut a page down the middle, as it is shown, into a left and a right page. */
export function halve(p) {
  const { w, h } = viewSize(p);
  const part = (x) => ({ ...p, id: uid(), crop: rectToBase(p, x, 0, x + w / 2, h) });
  return [part(0), part(w / 2)];
}
