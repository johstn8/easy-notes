'use strict';
const $ = id => document.getElementById(id);
const uid = () => crypto.randomUUID();
const ICON = {
  x: '<svg viewBox="0 0 14 14"><path d="m3 3 8 8M11 3l-8 8"/></svg>',
  bin: '<svg viewBox="0 0 20 20"><path d="M4 6h12M8 6V4h4v2M5.5 6l.7 10h7.6l.7-10"/></svg>',
};

// ---- Speicher: in der App Dateien über Swift, im Browser (zum Testen) localStorage ----
const bridge = window.webkit?.messageHandlers?.zettel;
const send = (op, more) => bridge ? bridge.postMessage({ op, ...more }) : local(op, more);
async function local(op, { id, json } = {}) {
  if (op === 'load') return { notes: Object.keys(localStorage).filter(k => k.startsWith('note:')).map(k => localStorage[k]), state: localStorage.state || '' };
  if (op === 'save') localStorage['note:' + id] = json;
  if (op === 'trash') localStorage.removeItem('note:' + id);
  if (op === 'state') localStorage.state = json;
}

const notes = new Map();   // id -> {id, title, blocks, created, updated}
const panes = new Map();   // id -> Pane
const history = new Map(); // Notiz-id -> {undo, redo, kind, time}
let active = null, sidebar = true, ready = false;

const isBlank = n => !n.title.trim() && n.blocks.every(b => !b.html && b.type === 'text');
const newNote = () => { const t = Date.now(), n = { id: uid(), title: '', blocks: [], created: t, updated: t }; notes.set(n.id, n); return n; };
const plain = html => { const d = new DOMParser().parseFromString(html, 'text/html'); return d.body.textContent; };
const nameOf = n => n.title.trim() || plain(n.blocks.find(b => b.html)?.html || '').trim().slice(0, 80);

// ---- Ein Feld ----
class Pane {
  constructor(note) {
    this.id = uid();
    this.root = document.createElement('section');
    this.root.className = 'pane';
    this.root.innerHTML = `<header class="bar"><button type="button" class="x" title="Schließen (⌘W)" aria-label="Schließen">${ICON.x}</button></header>
      <div class="scroll"><textarea class="title" rows="1" placeholder="Überschrift" aria-label="Überschrift" spellcheck="false"></textarea><div class="ed" role="textbox" aria-multiline="true" aria-label="Notiz"></div></div>`;
    this.title = this.root.querySelector('.title');
    this.ed = new Editor(this.root.querySelector('.ed'), {
      onChange: () => this.changed(),
      onLeaveTop: () => this.focusTitle(),
      beforeChange: kind => this.snap(kind),
    });
    this.root.addEventListener('pointerdown', () => activate(this), true);
    this.root.addEventListener('focusin', () => activate(this));
    this.root.querySelector('.x').onclick = () => closePane(this);
    this.root.querySelector('.bar').addEventListener('pointerdown', e => {
      if (!e.target.closest('.x')) startDrag(e, { pane: this, label: nameOf(this.note) || 'Überschrift' });
    });
    this.title.addEventListener('beforeinput', e => {
      if (e.inputType.startsWith('history')) e.preventDefault(); else this.snap('title');
    });
    this.title.addEventListener('input', () => {
      if (this.title.value.includes('\n')) this.title.value = this.title.value.replace(/\s*\n\s*/g, ' ');
      this.fit(); this.changed();
    });
    this.title.addEventListener('keydown', e => {
      const end = this.title.selectionStart === this.title.value.length;
      if (e.isComposing || !(e.key === 'Enter' || (e.key === 'ArrowDown' && end) || (e.key === 'Tab' && !e.shiftKey))) return;
      e.preventDefault();
      this.ed.root.focus();
      this.ed.caret(this.ed.root.firstElementChild, 0);
    });
    new ResizeObserver(() => this.fit()).observe(this.root);
    panes.set(this.id, this);
    $('work').append(this.root);
    this.show(note);
  }
  show(note) {
    this.note = note;
    this.title.value = note.title;
    this.ed.blocks = note.blocks;
    this.root.querySelector('.scroll').scrollTop = 0;
    this.fit();
  }
  fit() { this.title.style.height = 'auto'; this.title.style.height = this.title.scrollHeight + 'px'; }
  focusTitle() { this.title.focus(); this.title.setSelectionRange(this.title.value.length, this.title.value.length); }
  focus() { if (this.note.title || !isBlank(this.note)) this.ed.caretEnd(); else this.focusTitle(); }

  changed() { this.dirty = true; saveSoon(); }
  read() { this.note.title = this.title.value; this.note.blocks = this.ed.blocks; }

  // Widerrufen: Zustände der ganzen Notiz, schnelles Tippen wird zusammengefasst
  state() { return { title: this.title.value, blocks: this.ed.root.innerHTML, sel: document.activeElement === this.title ? this.title.selectionStart : this.ed.save() }; }
  snap(kind) {
    let h = history.get(this.note.id);
    if (!h) history.set(this.note.id, h = { undo: [], redo: [] });
    const now = Date.now();
    if (kind && kind === h.kind && now - h.time < 800) { h.time = now; return; }
    h.undo.push(this.state());
    if (h.undo.length > 200) h.undo.shift();
    h.redo = []; h.kind = kind; h.time = now;
  }
  step(from, to) {
    const h = history.get(this.note.id), now = this.state();
    let s;
    while ((s = h?.[from].pop()) && s.title === now.title && s.blocks === now.blocks);
    if (!s) return;
    h[to].push(now); h.kind = null;
    this.title.value = s.title; this.fit();
    this.ed.root.innerHTML = s.blocks;
    if (typeof s.sel === 'number') { this.title.focus(); this.title.setSelectionRange(s.sel, s.sel); }
    else { this.ed.root.focus(); this.ed.restore(s.sel); }
    this.ed.done();
  }
}

// ---- Speichern ----
let timer = 0;
function saveSoon() { clearTimeout(timer); timer = setTimeout(flush, 250); }
async function flush() {
  clearTimeout(timer); timer = 0;
  const jobs = [];
  let any = false;
  for (const p of panes.values()) {
    if (!p.dirty) continue;
    p.dirty = false;
    const before = JSON.stringify([p.note.title, p.note.blocks]);
    p.read();
    if (before === JSON.stringify([p.note.title, p.note.blocks]) && !p.note.failed) continue;
    p.note.updated = Date.now();
    any = true;
    jobs.push(isBlank(p.note) && !p.note.saved ? null : store(p.note));
  }
  if (any) drawList();
  jobs.push(saveState());
  try { await Promise.all(jobs); } catch (e) { toast('Speichern hat nicht geklappt: ' + (e.message || e)); }
}
async function store(n) {
  n.saved = true; n.failed = false;
  const { saved, failed, ...data } = n;
  try { await send('save', { id: n.id, json: JSON.stringify(data) }); }
  catch (e) { // beim nächsten Tippen oder Fensterwechsel erneut versuchen
    n.failed = true;
    for (const p of panes.values()) if (p.note === n) p.dirty = true;
    throw e;
  }
}
function saveState() {
  if (!ready) return;
  const pack = n => n.pane ? { note: panes.get(n.pane).note.id, active: panes.get(n.pane) === active || undefined } : { dir: n.dir, sizes: n.sizes, kids: n.kids.map(pack) };
  return send('state', { json: JSON.stringify({ sidebar, tree: Layout.tree && pack(Layout.tree) }) });
}
// Leere, nie benutzte Notizen verschwinden beim Verlassen wieder.
function leave(p) {
  flush();
  if (isBlank(p.note)) { if (p.note.saved) send('trash', { id: p.note.id }); notes.delete(p.note.id); history.delete(p.note.id); }
}

// ---- Felder anordnen ----
function arrange() {
  const work = $('work');
  work.querySelectorAll('.divider').forEach(d => d.remove());
  const css = (e, r) => Object.assign(e.style, { left: r.x + '%', top: r.y + '%', width: r.w + '%', height: r.h + '%' });
  Layout.measure((id, r) => css(panes.get(id).root, r), (node, i, r, all) => {
    const d = document.createElement('div');
    d.className = 'divider ' + node.dir;
    if (node.dir === 'row') Object.assign(d.style, { left: r.x + '%', top: r.y + '%', height: r.h + '%' });
    else Object.assign(d.style, { top: r.y + '%', left: r.x + '%', width: r.w + '%' });
    d.onpointerdown = e => resize(e, node, i, all);
    d.ondblclick = () => { const s = (node.sizes[i] + node.sizes[i - 1]) / 2; node.sizes[i] = node.sizes[i - 1] = s; arrange(); };
    work.append(d);
  });
  saveSoon();
}
function resize(e, node, i, all) {
  if (e.button) return;
  e.preventDefault();
  const row = node.dir === 'row', box = $('work').getBoundingClientRect();
  const px = (row ? box.width * all.w : box.height * all.h) / 100;
  const from = row ? e.clientX : e.clientY, a = node.sizes[i - 1], sum = a + node.sizes[i];
  const lo = Math.min(Layout.min(node.kids[i - 1], node.dir) / px, sum / 2), hi = sum - Math.min(Layout.min(node.kids[i], node.dir) / px, sum / 2);
  document.body.classList.add('resize-' + node.dir);
  const move = ev => {
    const s = Math.min(hi, Math.max(lo, a + ((row ? ev.clientX : ev.clientY) - from) / px));
    node.sizes[i - 1] = s; node.sizes[i] = sum - s;
    arrange();
  };
  const up = () => { removeEventListener('pointermove', move); removeEventListener('pointerup', up); document.body.classList.remove('resize-' + node.dir); };
  addEventListener('pointermove', move);
  addEventListener('pointerup', up);
}

function activate(p) {
  if (active === p) return;
  active?.root.classList.remove('active');
  active = p;
  p.used = Date.now();
  p.root.classList.add('active');
  drawList();
  saveSoon();
}
function openNote(note) {
  const there = [...panes.values()].find(p => p.note === note);
  if (there) { activate(there); there.focus(); return; }
  leave(active);
  active.show(note);
  drawList(); saveSoon();
  active.focus();
}
function addPane(note, side, target) {
  const p = new Pane(note);
  Layout.insert({ pane: p.id }, side, target?.id);
  arrange(); activate(p); p.focus();
  return p;
}
function splitActive() {
  const b = active.root.getBoundingClientRect();
  addPane(newNote(), b.width >= 480 ? 'right' : 'bottom', active);
}
function closePane(p = active) {
  leave(p);
  if (panes.size === 1) { p.show(newNote()); drawList(); p.focus(); flush(); send('close'); return; }
  panes.delete(p.id);
  p.root.remove();
  Layout.remove(p.id);
  if (active === p) {
    active = null;
    const next = [...panes.values()].sort((a, b) => (b.used || 0) - (a.used || 0))[0];
    activate(next); next.focus();
  }
  arrange(); drawList();
}

// ---- Ziehen: Felder und Notizen aus dem Verlauf ----
function hit(x, y, src) {
  const w = $('work').getBoundingClientRect();
  if (x < w.left || x > w.right || y < w.top || y > w.bottom) return null;
  const strip = (side, f, l, t, wd, h) => ({
    left: side === 'right' ? l + wd * (1 - f) : l, top: side === 'bottom' ? t + h * (1 - f) : t,
    width: side === 'left' || side === 'right' ? wd * f : wd, height: side === 'top' || side === 'bottom' ? h * f : h,
  });
  const near = (l, t, wd, h) => Object.entries({ left: x - l, right: l + wd - x, top: y - t, bottom: t + h - y }).sort((a, b) => a[1] - b[1])[0];
  if (Layout.tree.kids) { // ganz am Rand: über die volle Höhe bzw. Breite
    const [side, d] = near(w.left, w.top, w.width, w.height);
    if (d < 18) return { side, box: strip(side, Layout.tree.dir === (side === 'left' || side === 'right' ? 'row' : 'col') ? 1 / (Layout.tree.kids.length + 1) : .5, 0, 0, w.width, w.height) };
  }
  for (const p of panes.values()) {
    const b = p.root.getBoundingClientRect();
    if (x < b.left || x > b.right || y < b.top || y > b.bottom) continue;
    if (p === src) return null;
    const rel = Object.entries({ left: (x - b.left) / b.width, right: (b.right - x) / b.width, top: (y - b.top) / b.height, bottom: (b.bottom - y) / b.height }).sort((a, c) => a[1] - c[1])[0];
    const at = [b.left - w.left, b.top - w.top, b.width, b.height];
    if (rel[1] > .3) return { target: p, box: { left: at[0], top: at[1], width: at[2], height: at[3] } };
    return { target: p, side: rel[0], box: strip(rel[0], .5, ...at) };
  }
  return null;
}
function startDrag(e, { pane, note, label }) {
  if (e.button) return;
  if (pane) e.preventDefault();
  const x0 = e.clientX, y0 = e.clientY;
  let on = false, to = null, ghost, drop;
  const move = ev => {
    if (!on) {
      if (Math.hypot(ev.clientX - x0, ev.clientY - y0) < 5) return;
      on = true;
      document.body.classList.add('dragging');
      ghost = Object.assign(document.createElement('div'), { id: 'ghost', textContent: label });
      drop = Object.assign(document.createElement('div'), { id: 'drop', hidden: true });
      document.body.append(ghost); $('work').append(drop);
    }
    ghost.style.transform = `translate(${ev.clientX}px, ${ev.clientY}px)`;
    to = hit(ev.clientX, ev.clientY, pane);
    drop.hidden = !to;
    if (to) for (const k in to.box) drop.style[k] = to.box[k] + 'px';
  };
  const stop = () => {
    removeEventListener('pointermove', move); removeEventListener('pointerup', up); removeEventListener('keydown', esc, true);
    document.body.classList.remove('dragging');
    ghost?.remove(); drop?.remove();
  };
  const up = () => {
    stop();
    if (!on) return;
    const mute = ev => ev.stopPropagation(); // der Klick, der auf das Ziehen folgt, soll nichts öffnen
    addEventListener('click', mute, true);
    setTimeout(() => removeEventListener('click', mute, true));
    if (to) dropped(to, pane, note);
  };
  const esc = ev => { if (ev.key === 'Escape') { ev.preventDefault(); ev.stopPropagation(); stop(); } };
  addEventListener('pointermove', move); addEventListener('pointerup', up); addEventListener('keydown', esc, true);
}
function dropped({ side, target }, pane, note) {
  if (note) pane = [...panes.values()].find(p => p.note === note); // schon offen: Feld verschieben
  if (pane === target && target) return pane.focus();
  if (!pane) {
    if (side) return addPane(note, side, target);
    activate(target);
    return openNote(note);
  }
  if (side) {
    Layout.remove(pane.id);
    Layout.insert({ pane: pane.id }, side, target?.id);
  } else Layout.swap(pane.id, target.id);
  arrange(); activate(pane); pane.focus();
}

// ---- Seitenleiste ----
function drawList() {
  if (!ready) return;
  const all = [...notes.values()].filter(n => !isBlank(n)).sort((a, b) => b.updated - a.updated);
  const day = new Date(); day.setHours(0, 0, 0, 0);
  const group = t => t >= +day ? 'Heute' : t >= +day - 864e5 ? 'Gestern' : t >= +day - 7 * 864e5 ? 'Letzte 7 Tage' : 'Älter';
  const out = [];
  let last = '';
  for (const n of all) {
    const g = group(n.updated);
    if (g !== last) { const h = document.createElement('h2'); h.textContent = last = g; out.push(h); }
    const row = document.createElement('div'), open = document.createElement('button'), del = document.createElement('button');
    row.className = 'item' + (active?.note === n ? ' active' : '');
    open.className = 'open' + (n.title.trim() ? '' : ' untitled');
    open.type = del.type = 'button';
    open.textContent = nameOf(n) || 'Ohne Überschrift';
    open.onclick = () => openNote(n);
    open.onpointerdown = e => startDrag(e, { note: n, label: open.textContent });
    del.className = 'del'; del.innerHTML = ICON.bin; del.title = 'In den Papierkorb';
    del.setAttribute('aria-label', `„${open.textContent}“ in den Papierkorb`);
    del.onclick = () => remove(n);
    row.append(open, del);
    out.push(row);
  }
  if (!out.length) { const p = document.createElement('p'); p.textContent = 'Noch keine Notizen.'; out.push(p); }
  $('list').replaceChildren(...out);
}
async function remove(n) {
  await flush();
  const p = [...panes.values()].find(x => x.note === n);
  if (p) { if (panes.size > 1) closePane(p); else { p.show(newNote()); p.focus(); } }
  notes.delete(n.id);
  drawList();
  try { await send('trash', { id: n.id }); } catch (e) { notes.set(n.id, n); drawList(); return toast('Löschen hat nicht geklappt: ' + (e.message || e)); }
  toast('Notiz im Papierkorb', 'Zurückholen', () => { notes.set(n.id, n); store(n); openNote(n); });
}
let toastTimer;
function toast(text, label, action) {
  const t = $('toast');
  t.replaceChildren(text);
  if (label) { const b = document.createElement('button'); b.type = 'button'; b.textContent = label; b.onclick = () => { t.hidden = true; action(); }; t.append(b); }
  t.hidden = false;
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => t.hidden = true, 6000);
}

// ---- Befehle & Tasten ----
const commands = {
  selectAll: () => {
    if (document.activeElement === active.title) return active.title.select();
    const r = document.createRange();
    r.selectNodeContents(active.ed.root);
    active.ed.root.focus(); getSelection().removeAllRanges(); getSelection().addRange(r);
  },
  newNote: () => isBlank(active.note) && !active.dirty ? active.focusTitle() : openNote(newNote()),
  newPane: splitActive,
  closePane: () => closePane(),
  undo: () => active.step('undo', 'redo'),
  redo: () => active.step('redo', 'undo'),
  mark: () => { active.ed.toggleMark(); showMark(); },
  sidebar: () => { sidebar = !sidebar; document.body.classList.toggle('closed', !sidebar); saveSoon(); },
};
for (const c of ['bold', 'italic', 'underline', 'strikeThrough']) commands[c] = () => active.ed.format(c);
for (const t of TYPES) commands[t.type] = () => active.ed.setType(t.type);

const KEYS = {
  'n': 'newNote', 'N': 'newPane', 'w': 'closePane', 'a': 'selectAll', 'b': 'bold', 'i': 'italic', 'u': 'underline', 'S': 'strikeThrough', 'H': 'mark',
  'z': 'undo', 'Z': 'redo', 'y': 'redo', 'alt+0': 'text', 'alt+4': 'todo', 'alt+5': 'bullet', 'alt+6': 'number', 'alt+7': 'callout', 'alt+s': 'sidebar',
};
addEventListener('keydown', e => {
  if (!(e.metaKey || e.ctrlKey) || e.isComposing) return;
  const key = e.altKey ? 'alt+' + e.code.replace(/^(Digit|Key)/, '').toLowerCase() : e.shiftKey ? e.key.toUpperCase() : e.key.toLowerCase();
  const c = KEYS[key];
  if (!c) return;
  e.preventDefault();
  if (!e.repeat || /undo|redo/.test(c)) commands[c]();
});

function showMark() { $('mark').setAttribute('aria-pressed', !!active?.ed.inMark()); }
document.addEventListener('selectionchange', showMark);
for (const id of ['mark', 'toggle', 'new']) $(id).onmousedown = e => e.preventDefault(); // Cursor bleibt im Text
$('mark').onclick = () => commands.mark();
$('toggle').onclick = () => commands.sidebar();
$('new').onclick = () => commands.newNote();
addEventListener('contextmenu', e => { if (!e.target.closest('.ed, .title')) e.preventDefault(); });
for (const t of ['dragover', 'drop']) addEventListener(t, e => e.preventDefault()); // keine fremden Dateien hineinziehen
addEventListener('dragstart', e => e.preventDefault());
addEventListener('blur', () => flush());

// ---- Start ----
(async () => {
  const data = await send('load');
  for (const s of data.notes) {
    try { const n = JSON.parse(s); if (n.id && Array.isArray(n.blocks)) notes.set(n.id, { title: '', ...n, saved: true }); } catch { /* kaputte Datei überspringen */ }
  }
  let st = {};
  try { st = JSON.parse(data.state); } catch { /* erster Start */ }
  if (st.sidebar === false) { sidebar = false; document.body.classList.add('closed'); }
  let focus = null;
  const seen = new Set();
  const build = n => {
    if (n.kids) {
      const kids = n.kids.map(build), ok = n.sizes?.length === kids.length && n.sizes.every(s => s > 0);
      return { dir: n.dir === 'col' ? 'col' : 'row', kids, sizes: ok ? n.sizes : kids.map(() => 1 / kids.length) };
    }
    const note = !seen.has(n.note) && notes.get(n.note) || newNote();
    seen.add(note.id);
    const p = new Pane(note);
    if (n.active || !focus) focus = p;
    return { pane: p.id };
  };
  Layout.tree = build(st.tree || {});
  ready = true;
  arrange(); activate(focus); drawList(); focus.focus();
  document.documentElement.dataset.ready = '';
})();

window.zettel = { cmd: c => commands[c]?.(), flush };
