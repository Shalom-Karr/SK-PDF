// The pages laid out on the mat: thumbnails, selecting, moving.
import { numberItem, viewSize } from './draw.js';
import { $, $$, S, changed, commit } from './state.js';
import { Sheet } from './sheet.js';

const mat = $('#mat'), list = $('#pages');
const cards = new Map(); // page id -> card
export const view = { size: Number(localStorage.getItem('size')) || (innerWidth < 600 ? 140 : 170), list: localStorage.getItem('list') === 'yes' };
let active = null, anchor = null, editPage = () => {}, showMenu = () => {};

/* ---------- thumbnails ---------- */
const queue = new Set();
let running = 0;
function pump() {
  while (running < 2 && queue.size) {
    const card = queue.values().next().value;
    queue.delete(card);
    running++;
    draw(card).finally(() => { running--; pump(); });
  }
}
async function draw(card) {
  const p = card.page;
  await card.sheet.render(p);
  if (!card.near) return card.sheet.release();
  compose(card);
}
function compose(card) {
  const p = card.page;
  card.sheet.compose(p, S.numbers ? [...p.items, numberItem(p, card.i, S.pages.length, S.numbers)] : p.items);
}
const watch = new IntersectionObserver((es) => {
  for (const e of es) {
    const card = e.target.card;
    card.near = e.isIntersecting;
    if (card.near) queue.add(card); else { queue.delete(card); card.sheet.release(); }
  }
  pump();
}, { root: mat, rootMargin: '500px' });

const cellSize = () => (view.list ? 56 : view.size);
function layoutCard(card) {
  const v = viewSize(card.page), t = cellSize();
  card.sheet.layout(card.page, Math.min(t / v.w, (t * 1.3) / v.h));
}

function makeCard(p) {
  const li = document.createElement('li');
  li.className = 'card';
  li.tabIndex = -1;
  li.dataset.id = p.id;
  li.innerHTML = '<div class="spot"></div><label class="tick"><input type="checkbox" tabindex="-1"></label><div class="under"><b></b><span></span><button type="button" class="edit" tabindex="-1">Edit</button></div>';
  const card = { li, sheet: new Sheet(), page: p, no: $('b', li), from: $('span', li), tick: $('input', li), edit: $('.edit', li) };
  li.card = card;
  $('.spot', li).append(card.sheet.el);
  watch.observe(li);
  return card;
}

export function renderGrid(what) {
  if (what === 'sel') return renderSelection();
  const total = S.pages.length;
  list.className = view.list ? 'as-list' : '';
  list.style.setProperty('--cell', `${cellSize()}px`);
  const t = `${cellSize()}/${view.list}`, num = S.numbers && JSON.stringify([S.numbers, total]);
  const live = new Set();
  let at = list.firstElementChild;
  S.pages.forEach((p, i) => {
    let card = cards.get(p.id);
    if (!card) cards.set(p.id, card = makeCard(p));
    live.add(p.id);
    if (card.li !== at) list.insertBefore(card.li, at); else at = at.nextElementSibling;
    const moved = card.i !== i, other = card.page !== p || card.t !== t;
    if (moved) card.no.textContent = i + 1;
    if (!moved && !other && card.num === num) return;
    Object.assign(card, { page: p, i, t, num });
    if (other || !card.name) {
      const src = S.sources.get(p.src);
      card.name = src.kind === 'pdf' ? `page ${p.n + 1}, ${src.name}` : src.name;
      card.from.textContent = card.from.title = card.name;
      layoutCard(card);
    }
    if (card.near) queue.add(card);
  });
  for (const [id, card] of cards) {
    if (live.has(id)) continue;
    watch.unobserve(card.li);
    queue.delete(card);
    card.sheet.release();
    card.li.remove();
    cards.delete(id);
  }
  if (!live.has(active)) active = S.pages[0]?.id ?? null;
  renderSelection();
  pump();
}

function renderSelection() {
  for (const [id, c] of cards) {
    const on = S.sel.has(id), now = id === active;
    c.li.classList.toggle('on', on);
    c.tick.checked = on;
    c.tick.setAttribute('aria-label', `Select page ${c.i + 1}`);
    c.edit.setAttribute('aria-label', `Edit page ${c.i + 1}`);
    c.li.setAttribute('aria-label', `Page ${c.i + 1}, from ${c.name}${on ? ', selected' : ''}`);
    c.li.tabIndex = c.tick.tabIndex = c.edit.tabIndex = now ? 0 : -1;
  }
}

/* ---------- selecting ---------- */
export function select(ids, { add = false } = {}) {
  if (!add) S.sel.clear();
  for (const id of ids) S.sel.add(id);
  changed('sel');
}
export function selectRange(text) {
  const ids = [], n = S.pages.length;
  for (const part of text.split(/[,;\s]+(?![-–])/)) {
    const m = part.match(/^(\d+)?\s*([-–]?)\s*(\d+)?$/);
    if (!m || (!m[1] && !m[3])) continue;
    let a = Number(m[1] || 1), b = m[2] ? Number(m[3] || n) : a;
    if (a > b) [a, b] = [b, a];
    for (let i = Math.max(1, a); i <= Math.min(n, b); i++) ids.push(S.pages[i - 1].id);
  }
  select(ids);
  if (ids.length) focusCard(ids[0]);
  return ids.length;
}
const indexOf = (id) => S.pages.findIndex((p) => p.id === id);
function pick(id, e) {
  active = id;
  if (e.shiftKey && anchor && indexOf(anchor) >= 0) {
    const [a, b] = [indexOf(anchor), indexOf(id)].sort((x, y) => x - y);
    return select(S.pages.slice(a, b + 1).map((p) => p.id), { add: e.ctrlKey || e.metaKey });
  }
  anchor = id;
  if (e.ctrlKey || e.metaKey) { if (!S.sel.delete(id)) S.sel.add(id); changed('sel'); } else select([id]);
}
export function focusCard(id) {
  active = id;
  renderSelection();
  const li = cards.get(id)?.li;
  li?.focus({ preventScroll: true });
  li?.scrollIntoView({ block: 'nearest' });
}
export const activeId = () => active;

list.addEventListener('click', (e) => {
  const li = e.target.closest('.card');
  if (!li) return;
  if (e.target.closest('.edit')) return editPage(li.dataset.id);
  if (e.target.closest('.tick')) {
    if (e.target.tagName !== 'INPUT') return; // the label forwards its click to the checkbox
    return pick(li.dataset.id, { shiftKey: e.shiftKey, ctrlKey: true });
  }
  pick(li.dataset.id, e);
});
list.addEventListener('dblclick', (e) => {
  const li = e.target.closest('.card');
  if (li && !e.target.closest('.tick, .edit')) editPage(li.dataset.id);
});
list.addEventListener('contextmenu', (e) => {
  const li = e.target.closest('.card');
  if (!li) return;
  e.preventDefault();
  if (!S.sel.has(li.dataset.id)) pick(li.dataset.id, {});
  showMenu(e.clientX, e.clientY);
});

/** Keys while a page on the mat has the focus. Returns true when used. */
export function gridKey(e) {
  if (!document.activeElement?.classList.contains('card')) return false;
  const i = indexOf(active), all = $$('.card', list);
  if (e.key === ' ') { if (!S.sel.delete(active)) S.sel.add(active); anchor = active; changed('sel'); return true; }
  if (e.key === 'Enter') { editPage(active); return true; }
  const top = all[0].offsetTop, cols = Math.max(1, all.findIndex((c) => c.offsetTop > top) < 0 ? all.length : all.findIndex((c) => c.offsetTop > top));
  const to = { ArrowLeft: i - 1, ArrowRight: i + 1, ArrowUp: i - cols, ArrowDown: i + cols, Home: 0, End: S.pages.length - 1 }[e.key];
  if (to === undefined) return false;
  if (e.altKey) {
    if (!S.sel.has(active)) select([active]);
    moveBy(to - i);
    return true;
  }
  if (to < 0 || to >= S.pages.length) return true;
  const id = S.pages[to].id;
  if (e.shiftKey) { anchor ||= active; pick(id, { shiftKey: true }); }
  focusCard(id);
  return true;
}

/* ---------- moving ---------- */
/** Put the selected pages together so the first of them lands at index `to` of the rest. */
export function moveTo(to) {
  const group = S.pages.filter((p) => S.sel.has(p.id)), rest = S.pages.filter((p) => !S.sel.has(p.id));
  to = Math.max(0, Math.min(rest.length, to));
  const pages = [...rest.slice(0, to), ...group, ...rest.slice(to)];
  if (pages.every((p, i) => p === S.pages[i])) return;
  commit({ pages });
  if (document.activeElement === document.body || document.activeElement.classList.contains('card')) focusCard(S.sel.has(active) ? active : group[0].id);
}
export function moveBy(d) {
  const first = S.pages.findIndex((p) => S.sel.has(p.id));
  if (first < 0) return;
  const before = first, last = S.pages.findLastIndex((p) => S.sel.has(p.id));
  const gathered = last - first + 1 === S.sel.size;
  moveTo(d > 0 && !gathered ? before + d - 1 : before + d);
}

const still = matchMedia('(prefers-reduced-motion: reduce)').matches;
window.Sortable.create(list, {
  animation: still ? 0 : 160, delay: 220, delayOnTouchOnly: true, touchStartThreshold: 6,
  filter: '.tick, .edit', preventOnFilter: false, ghostClass: 'ghost', scroll: mat, scrollSensitivity: 90, scrollSpeed: 16,
  onStart({ item }) {
    if (!S.sel.has(item.dataset.id)) { active = anchor = item.dataset.id; select([item.dataset.id]); }
    item.dataset.count = S.sel.size;
    list.classList.toggle('moving-many', S.sel.size > 1);
  },
  onEnd({ item }) {
    delete item.dataset.count;
    list.classList.remove('moving-many');
    const order = $$('.card', list).map((c) => c.dataset.id);
    const to = order.slice(0, order.indexOf(item.dataset.id)).filter((id) => !S.sel.has(id)).length;
    active = item.dataset.id;
    moveTo(to);
    renderGrid();
  },
});

/* ---------- drag a box around pages ---------- */
mat.addEventListener('pointerdown', (e) => {
  if (e.pointerType === 'touch' || e.button || (e.target !== mat && e.target !== list)) return;
  if (e.offsetX > mat.clientWidth) return; // the scroll bar
  const r = mat.getBoundingClientRect();
  const at = (ev) => [ev.clientX - r.left + mat.scrollLeft, ev.clientY - r.top + mat.scrollTop];
  const [x0, y0] = at(e), box = document.createElement('div'), keep = e.shiftKey || e.ctrlKey ? [...S.sel] : [];
  box.className = 'marquee';
  mat.append(box);
  mat.setPointerCapture(e.pointerId);
  const move = (ev) => {
    const [x, y] = at(ev);
    Object.assign(box.style, { left: `${Math.min(x, x0)}px`, top: `${Math.min(y, y0)}px`, width: `${Math.abs(x - x0)}px`, height: `${Math.abs(y - y0)}px` });
  };
  const end = () => {
    mat.removeEventListener('pointermove', move);
    const b = box.getBoundingClientRect();
    box.remove();
    const hit = $$('.card', list).filter((c) => { const q = c.getBoundingClientRect(); return q.left < b.right && q.right > b.left && q.top < b.bottom && q.bottom > b.top; });
    select([...keep, ...hit.map((c) => c.dataset.id)]);
  };
  mat.addEventListener('pointermove', move);
  mat.addEventListener('lostpointercapture', end, { once: true });
});

export function setView(next) {
  Object.assign(view, next);
  localStorage.setItem('size', view.size);
  localStorage.setItem('list', view.list ? 'yes' : 'no');
  renderGrid();
}
export function initGrid(hooks) { editPage = hooks.edit; showMenu = hooks.menu; }
