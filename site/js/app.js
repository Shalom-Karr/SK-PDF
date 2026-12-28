// Start screen, toolbar, dialogs, keys and saving.
import { $, $$, S, Cancelled, WHY, addPdf, addPicturePage, canRedo, canUndo, changed, commit, forget, keepSoon, keeping, lastWork, makeFile, newPage, onChange, patchPages, plural, redo, reopen, startOver, stopWorker, toast, undo, uid } from './state.js';
import { activeId, focusCard, gridKey, initGrid, moveBy, moveTo, renderGrid, select, selectRange, setView, view } from './grid.js';
import { closeEditor, editing, editorKey, halve, openEditor, refresh } from './editor.js';

const body = document.body, nameBox = $('#name');

/* ---------- menus and dialogs ---------- */
for (const b of $$('[data-menu]')) {
  const m = $(b.dataset.menu);
  b.setAttribute('popovertarget', m.id);
  m.addEventListener('toggle', (e) => {
    b.setAttribute('aria-expanded', e.newState === 'open');
    if (e.newState !== 'open') return;
    const r = b.getBoundingClientRect();
    m.style.left = `${Math.max(8, Math.min(r.left, innerWidth - m.offsetWidth - 8))}px`;
    m.style.top = `${r.bottom + 6}px`;
    m.style.maxHeight = `${innerHeight - r.bottom - 14}px`;
  });
  m.addEventListener('click', (e) => { if (e.target.closest('button')) m.hidePopover(); });
}
document.addEventListener('keydown', (e) => {
  const m = e.target.closest?.('[popover]');
  if (!m || !['ArrowDown', 'ArrowUp'].includes(e.key) || e.target.tagName !== 'BUTTON') return;
  e.preventDefault();
  const all = $$('button', m).filter((b) => !b.disabled);
  all[(all.indexOf(e.target) + (e.key === 'ArrowDown' ? 1 : -1) + all.length) % all.length].focus();
});
/** Show a dialog; resolves true when its form is sent, false when closed. */
function dialog(id) {
  const d = $(id);
  d.returnValue = '';
  d.showModal();
  return new Promise((ok) => { d.addEventListener('close', () => ok(d.returnValue === 'ok'), { once: true }); });
}
for (const b of $$('dialog [data-close]')) b.onclick = () => b.closest('dialog').close();

const busy = $('#busy');
let stopped = false;
function working(text) { $('#busytext').textContent = text; if (!busy.open) { stopped = false; busy.showModal(); } }
const idle = () => busy.close();
$('#stop').onclick = () => { stopped = true; stopWorker(); idle(); };
busy.addEventListener('cancel', (e) => { e.preventDefault(); $('#stop').click(); });

/* ---------- opening ---------- */
async function askPassword(name, wrong) {
  const wasBusy = busy.open;
  if (wasBusy) busy.close();
  $('#lockname').textContent = name;
  $('#wrong').hidden = !wrong;
  $('#unlockpw').value = '';
  const ok = await dialog('#unlock');
  if (wasBusy) busy.showModal();
  return ok ? $('#unlockpw').value : null;
}

let opening = false;
async function openFiles(files) {
  files = [...files];
  if (!files.length) return;
  if (opening) return toast('Still opening the last files. Add these when it is done.', { error: true });
  opening = true;
  const first = !S.pages.length, pages = [];
  working('Opening');
  for (const [i, f] of files.entries()) {
    if (stopped) break;
    working(`Opening ${f.name}${files.length > 1 ? ` (${i + 1} of ${files.length})` : ''}`);
    const refuse = (why) => toast(`${f.name} ${why}`, { error: true });
    try {
      if (!f.size) { refuse(WHY.empty); continue; }
      const isPdf = (await f.slice(0, 1024).text()).includes('%PDF-');
      if (!isPdf && /\.pdf$/i.test(f.name)) { refuse(WHY.damaged); continue; }
      if (!isPdf) {
        const { id, size } = await addPicturePage(f);
        pages.push(newPage(id, 0, size));
        continue;
      }
      const got = await addPdf(f, f.name, { askPassword });
      if (!got) { refuse('was left out, because it needs its password.'); continue; }
      const { id, info } = got;
      pages.push(...info.pages.map((size, n) => newPage(id, n, size)));
      if (first && files.length === 1) S.meta = info.meta;
      if (info.cut) refuse('is damaged but could be opened. Look through its pages before you rely on a copy.');
      if (info.restricted) toast(`${f.name} has limits set by its author, such as no printing or copying. A copy you save here will not carry them.`);
      if (info.fields) toast(`${f.name} is a form. Its answers are kept, but they can no longer be changed as form boxes.`);
    } catch (e) {
      if (e instanceof Cancelled) break;
      console.error(e);
      refuse(WHY[e.code] || WHY.failed);
    }
  }
  idle();
  opening = false;
  if (!pages.length) return;
  if (first) nameBox.value = files.length === 1 ? files[0].name.replace(/\.[^.]+$/, '') : 'combined';
  if (body.dataset.mode === 'start') { body.dataset.mode = 'pages'; body.classList.add('deal'); setTimeout(() => body.classList.remove('deal'), 900); scrollTo(0, 0); }
  commit({ pages: [...S.pages, ...pages] });
  focusCard(pages[0].id);
}
const input = $('#files');
input.onchange = () => { openFiles(input.files); input.value = ''; };
const browse = () => input.click();
for (const b of $$('[data-open]')) b.onclick = browse;
$('#sample').onclick = async () => {
  try {
    const r = await fetch('sample.pdf');
    if (!r.ok) throw new Error(r.status);
    openFiles([new File([await r.blob()], 'Block party.pdf')]);
  } catch { toast('The sample could not be loaded. Check the connection and try again.', { error: true }); }
};
let depth = 0;
const hasFiles = (e) => e.dataTransfer?.types.includes('Files');
addEventListener('dragenter', (e) => { if (hasFiles(e)) { depth++; body.classList.add('dropping'); } });
addEventListener('dragleave', (e) => { if (hasFiles(e) && --depth <= 0) { depth = 0; body.classList.remove('dropping'); } });
addEventListener('dragover', (e) => { if (hasFiles(e)) e.preventDefault(); });
addEventListener('drop', (e) => {
  if (!hasFiles(e)) return;
  e.preventDefault();
  depth = 0;
  body.classList.remove('dropping');
  if (!$('dialog[open]')) openFiles(e.dataTransfer.files);
});
addEventListener('paste', (e) => { if (e.clipboardData?.files.length && !$('dialog[open]')) openFiles(e.clipboardData.files); });

/* ---------- actions on the selected pages ---------- */
const chosen = () => S.pages.filter((p) => S.sel.has(p.id));
function each(fn) {
  const pages = [], made = [];
  for (const p of S.pages) {
    const r = S.sel.has(p.id) ? fn(p) : [p];
    if (S.sel.has(p.id)) made.push(...r.filter((q) => q !== p));
    pages.push(...r);
  }
  commit({ pages });
  if (made.length) { select(made.map((p) => p.id)); focusCard(made[0].id); }
}
const copy = (p) => ({ ...p, id: uid(), items: p.items.map((it) => ({ ...it, id: uid() })) });
const ACT = {
  edit: () => openEditor(chosen()[0].id),
  left: () => patchPages(S.sel, (p) => ({ rot: (p.rot + 270) % 360 })),
  right: () => patchPages(S.sel, (p) => ({ rot: (p.rot + 90) % 360 })),
  copy: () => each((p) => [p, copy(p)]),
  halve: () => each(halve),
  earlier: () => moveBy(-1),
  later: () => moveBy(1),
  extract: () => save(chosen(), `${fileName()} (${plural(S.sel.size, 'page')})`),
  delete: () => {
    const n = S.sel.size, at = S.pages.findIndex((p) => S.sel.has(p.id));
    commit({ pages: S.pages.filter((p) => !S.sel.has(p.id)) });
    const next = S.pages[Math.min(at, S.pages.length - 1)];
    if (next) focusCard(next.id);
    toast(`Deleted ${plural(n, 'page')}.`, { action: 'Undo', run: undo });
  },
  async moveto() {
    $('#place-no').max = S.pages.length;
    $('#place-no').value = S.pages.findIndex((p) => S.sel.has(p.id)) + 1;
    if (await dialog('#moveto')) moveTo(Number($('#place-no').value) - 1);
  },
  blank() {
    const at = S.sel.size ? S.pages.findLastIndex((p) => S.sel.has(p.id)) + 1 : S.pages.length;
    const like = S.pages[at - 1];
    const size = like ? (like.rot % 180 ? { w: like.h, h: like.w } : { w: like.w, h: like.h }) : { w: 595, h: 842 };
    const p = newPage('blank', 0, size);
    commit({ pages: S.pages.toSpliced(at, 0, p) });
    select([p.id]);
    focusCard(p.id);
  },
  byname: () => sortBy((a, b) => S.sources.get(a.src).name.localeCompare(S.sources.get(b.src).name, undefined, { numeric: true }) || a.n - b.n),
  original: () => { const order = [...S.sources.keys()]; sortBy((a, b) => order.indexOf(a.src) - order.indexOf(b.src) || a.n - b.n); },
  reverse: () => commit({ pages: S.pages.toReversed() }),
  all: () => select(S.pages.map((p) => p.id)),
  none: () => select([]),
  odd: () => select(S.pages.filter((_, i) => i % 2 === 0).map((p) => p.id)),
  even: () => select(S.pages.filter((_, i) => i % 2).map((p) => p.id)),
  undo, redo,
  grid: () => setView({ list: false }),
  list: () => setView({ list: true }),
  help: () => dialog('#help'),
  save: () => save(S.pages),
  async over() { if (await dialog('#over')) { closeEditor(); startOver(); body.dataset.mode = 'start'; } },
  async about() {
    for (const k of ['title', 'author', 'subject']) $(`#m-${k}`).value = S.meta[k];
    if (!await dialog('#about')) return;
    S.meta = Object.fromEntries(['title', 'author', 'subject'].map((k) => [k, $(`#m-${k}`).value.trim()]));
    keepSoon();
  },
  async password() {
    $('#pw1').value = $('#pw2').value = S.password;
    $('#pwbad').hidden = true;
    while (await dialog('#lock')) {
      const same = $('#pw1').value === $('#pw2').value;
      $('#pwbad').hidden = same;
      if (!same) continue;
      S.password = $('#pw1').value;
      changed('sel');
      toast(S.password ? 'Files you save now will ask for this password.' : 'Files you save now will open without a password.');
      return;
    }
  },
  async numbers() {
    const n = S.numbers ?? { place: 'bottom-center', format: 'n', start: 1, size: 11 };
    $('#n-on').checked = true;
    for (const k of Object.keys(n)) $(`#n-${k}`).value = n[k];
    if (!await dialog('#numbers')) return;
    commit({ numbers: $('#n-on').checked ? { place: $('#n-place').value, format: $('#n-format').value, start: Number($('#n-start').value), size: Number($('#n-size').value) } : null });
  },
  split: splitDialog,
  async preview() {
    const blob = await make([{ name: fileName(), pages: S.pages }], false);
    if (!blob) return;
    const url = URL.createObjectURL(blob);
    if (!open(url, '_blank')) toast('Your PDF is ready to look at and print.', { action: 'Open it', run: () => open(url, '_blank') });
  },
};
const sortBy = (fn) => commit({ pages: S.pages.toSorted(fn) });
const needsSelection = new Set(['edit', 'left', 'right', 'copy', 'halve', 'earlier', 'later', 'moveto', 'extract', 'delete']);
function run(act) {
  if (needsSelection.has(act) && !S.sel.size) return;
  ACT[act]();
}
document.addEventListener('click', (e) => { const b = e.target.closest('[data-act]'); if (b) run(b.dataset.act); });

const menu = $('#pagemenu');
menu.addEventListener('click', () => menu.hidePopover());
initGrid({
  edit: openEditor,
  menu(x, y) {
    menu.showPopover();
    menu.style.left = `${Math.min(x, innerWidth - menu.offsetWidth - 8)}px`;
    menu.style.top = `${Math.max(8, Math.min(y, innerHeight - menu.offsetHeight - 8))}px`;
    $('button', menu).focus();
  },
});

$('#range').addEventListener('submit', (e) => {
  e.preventDefault();
  const n = selectRange($('#rangetext').value);
  if (!n) toast('No pages match. Write them like 1-3, 5.', { error: true });
});
$('#size').value = view.size;
$('#size').oninput = (e) => setView({ size: Number(e.target.value) });

/* ---------- saving ---------- */
const fileName = () => nameBox.value.replace(/[\\/:*?"<>|\x00-\x1f]/g, ' ').trim().replace(/\.pdf$/i, '') || 'document';
nameBox.addEventListener('change', keepSoon);

async function make(files, asZip) {
  working('Preparing');
  try {
    return await makeFile(files, asZip, working);
  } catch (e) {
    if (e instanceof Cancelled) return null;
    console.error(e);
    toast('The file could not be made. It may be too large for the memory this browser has; try saving fewer pages at a time.', { error: true });
    return null;
  } finally { idle(); }
}
function download(blob, name) {
  const a = document.createElement('a');
  a.href = URL.createObjectURL(blob);
  a.download = name;
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 60000);
}
const sizeText = (n) => (n < 1e6 ? `${Math.max(1, Math.round(n / 1e3))} KB` : `${(n / 1e6).toFixed(1)} MB`);
async function save(pages, name = fileName()) {
  if (!pages.length) return toast('There are no pages to save yet.', { error: true });
  const blob = await make([{ name, pages }], false);
  if (!blob) return;
  download(blob, `${name}.pdf`);
  toast(`Saved ${name}.pdf: ${plural(pages.length, 'page')}, ${sizeText(blob.size)}${S.password ? ', with a password' : ''}.`);
}

function parts() {
  const how = $('[name=how]:checked').value, total = S.pages.length;
  let starts = [0];
  if (how === 'every') {
    const n = Math.max(1, Math.floor(Number($('#every').value)) || 1);
    starts = Array.from({ length: Math.ceil(total / n) }, (_, i) => i * n);
  } else {
    starts = [...new Set([1, ...($('#at').value.match(/\d+/g) || []).map(Number)])].filter((n) => n >= 1 && n <= total).sort((a, b) => a - b).map((n) => n - 1);
  }
  return starts.map((s, i) => [s, starts[i + 1] ?? total]);
}
function countParts() { $('#parts').textContent = `This makes ${plural(parts().length, 'file')}, together in one ZIP file.`; }
$('#split').addEventListener('input', (e) => {
  if (e.target.id === 'every' || e.target.id === 'at') $(`[name=how][value=${e.target.id}]`).checked = true;
  countParts();
});
async function splitDialog() {
  countParts();
  if (!await dialog('#split')) return;
  const base = fileName(), pad = String(S.pages.length).length;
  const files = parts().map(([a, b]) => {
    const f = (n) => String(n).padStart(pad, '0');
    return { name: `${base} ${b - a === 1 ? `page ${f(b)}` : `pages ${f(a + 1)}-${f(b)}`}.pdf`, pages: S.pages.slice(a, b) };
  });
  const blob = await make(files, true);
  if (!blob) return;
  download(blob, `${base}.zip`);
  toast(`Saved ${base}.zip with ${plural(files.length, 'PDF')}.`);
}

/* ---------- keys ---------- */
document.addEventListener('keydown', (e) => {
  if (e.defaultPrevented || body.dataset.mode === 'start' || $('dialog[open]')) return;
  const typing = e.target.matches('input:not([type=checkbox], [type=range]), textarea, select');
  const ctrl = e.ctrlKey || e.metaKey, k = e.key.toLowerCase();
  const go = (fn) => { e.preventDefault(); fn(); };
  if (ctrl && k === 's') return go(ACT.save);
  if (ctrl && k === 'o') return go(browse);
  if (typing || e.target.closest('[popover]')) return;
  if (ctrl && k === 'z') return go(e.shiftKey ? redo : undo);
  if (ctrl && k === 'y') return go(redo);
  if (e.target.matches('input[type=range]')) return;
  if (editing()) { if (editorKey(e)) e.preventDefault(); return; }
  if (gridKey(e)) return e.preventDefault();
  if (ctrl && k === 'a') return go(ACT.all);
  if (ctrl && k === 'd') return go(() => run('copy'));
  if (ctrl || e.altKey) return;
  if (k === 'delete' || k === 'backspace') return go(() => { if (!S.sel.size && activeId()) select([activeId()]); run('delete'); });
  if (k === 'r') return go(() => { if (!S.sel.size && activeId()) select([activeId()]); run(e.shiftKey ? 'left' : 'right'); });
  if (k === 'escape') return go(ACT.none);
  if (k === '?') return go(ACT.help);
});

/* ---------- keeping the screen in step ---------- */
onChange((what) => {
  if (what === 'pages') { renderGrid(); refresh(); } else renderGrid('sel');
  const n = S.pages.length, k = S.sel.size;
  $('#count').textContent = k ? `${k} of ${plural(n, 'page')} selected` : plural(n, 'page');
  for (const b of $$('#bar [data-act], #pagemenu [data-act]')) if (needsSelection.has(b.dataset.act)) b.disabled = !k;
  for (const b of $$('[data-act=undo]')) b.disabled = !canUndo();
  for (const b of $$('[data-act=redo]')) b.disabled = !canRedo();
  for (const b of $$('[data-needs]')) b.disabled = !n;
  body.classList.toggle('picked', k > 0);
  $('#nopages').hidden = n > 0;
  $('#locked').hidden = !S.password;
});

/* ---------- look and settings ---------- */
const theme = $('#theme'), root = document.documentElement;
theme.value = localStorage.getItem('theme') || 'auto';
const setTheme = () => { root.dataset.theme = theme.value; };
theme.onchange = () => { localStorage.setItem('theme', theme.value); setTheme(); };
setTheme();
const keepBox = $('#keep');
keepBox.checked = keeping();
keepBox.onchange = () => {
  localStorage.setItem('keep', keepBox.checked ? 'yes' : 'no');
  if (keepBox.checked) keepSoon(); else forget();
};
addEventListener('beforeunload', (e) => { if (S.pages.length && body.dataset.kept !== 'yes') e.preventDefault(); });

/* ---------- start ---------- */
const work = await lastWork();
if (work?.pages.length) {
  $('#again').hidden = false;
  $('#lastname').textContent = `${work.name}, ${plural(work.pages.length, 'page')}`;
  $('#resume').onclick = async () => {
    working('Opening');
    try {
      await reopen(work, askPassword, working);
      if (S.pages.length) { body.dataset.mode = 'pages'; scrollTo(0, 0); }
    } catch (e) {
      if (!(e instanceof Cancelled)) toast('Your earlier work could not be opened again.', { error: true });
      console.error(e);
    }
    idle();
  };
  $('#discard').onclick = () => { forget(); $('#again').hidden = true; };
}
body.dataset.ready = 'yes';
if ('serviceWorker' in navigator && isSecureContext) navigator.serviceWorker.register('sw.js');
