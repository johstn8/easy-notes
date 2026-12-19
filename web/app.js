'use strict';
const $ = id => document.getElementById(id);
const uid = () => crypto.randomUUID();
const FITS = CSS.supports('field-sizing', 'content'); // Überschrift wächst von selbst mit
const div = cls => Object.assign(document.createElement('div'), { className: cls });
const ICON = {
  x: '<svg viewBox="0 0 14 14"><path d="m3 3 8 8M11 3l-8 8"/></svg>',
  bin: '<svg viewBox="0 0 20 20"><path d="M4 6h12M8 6V4h4v2M5.5 6l.7 10h7.6l.7-10"/></svg>',
};

// ---- Speicher: in der App Dateien über Swift, im Browser (zum Testen) localStorage ----
const bridge = window.webkit?.messageHandlers?.easynotes;
const send = (op, more) => bridge ? bridge.postMessage({ op, ...more }) : local(op, more);
async function local(op, { id, json } = {}) {
  if (op === 'load') return { notes: Object.keys(localStorage).filter(k => k.startsWith('note:')).map(k => localStorage[k]), state: localStorage.state || '' };
  if (op === 'save') localStorage['note:' + id] = json;
  if (op === 'trash') localStorage.removeItem('note:' + id);
  if (op === 'state') localStorage.state = json;
}


const notes = new Map();   // id -> {id, title, blocks, created, updated}: ein Zettel
const panes = new Map();   // id -> Pane: ein Zettel, der gerade auf einem offenen Block liegt
const pads = new Map();    // id -> {id, tree, el, active}: ein Block. Offen: Blätter {pane}. Zu (el = null): Blätter {note}
const history = new Map(); // Notiz-id -> {undo, redo, kind, time}
let tabs = [];             // ids der offenen Blöcke
let pad = null, active = null, sidebar = true, ready = false;

const GAP = 12;
const isBlank = n => !n.title.trim() && n.blocks.every(b => !b.html && b.type === 'text');
const newNote = () => { const t = Date.now(), n = { id: uid(), title: '', blocks: [], created: t, updated: t }; notes.set(n.id, n); return n; };
const plain = html => new DOMParser().parseFromString(html, 'text/html').body.textContent;
const nameOf = n => n.title.trim() || plain(n.blocks.find(b => b.html)?.html || '').trim().slice(0, 80);
const paneOf = note => [...panes.values()].find(p => p.note === note);
const notesOf = pd => Layout.leaves(pd.tree).map(l => l.pane ? panes.get(l.pane).note : notes.get(l.note)).filter(Boolean);

// ---- Ein Zettel ----
class Pane {
  constructor(note, pd) {
    this.id = uid();
    this.pad = pd;
    this.root = document.createElement('section');
    this.root.className = 'pane';
    this.root.innerHTML = `<header class="bar"><button type="button" class="x" title="Schließen (⌘W)" aria-label="Zettel schließen">${ICON.x}</button></header>
      <div class="scroll"><textarea class="title" rows="1" placeholder="Überschrift" aria-label="Überschrift" spellcheck="false"></textarea><div class="ed" role="textbox" aria-multiline="true" aria-label="Notiz"></div></div>`;
    this.title = this.root.querySelector('.title');
    this.scroll = this.root.querySelector('.scroll');
    this.ed = new Editor(this.root.querySelector('.ed'), {
      onChange: () => this.changed(),
      onLeaveTop: () => this.focusTitle(),
      beforeChange: kind => this.snap(kind),
    });
    this.root.addEventListener('pointerdown', () => activate(this), true);
    this.root.addEventListener('focusin', () => activate(this));
    this.root.querySelector('.x').onclick = () => closePane(this);
    const bar = this.root.querySelector('.bar');
    bar.addEventListener('pointerdown', e => { if (!e.target.closest('.x')) dragZettel(e, { pane: this }); });
    bar.addEventListener('mousedown', e => e.preventDefault()); // Cursor bleibt im Text
    this.title.addEventListener('beforeinput', e => {
      if (e.inputType.startsWith('history')) e.preventDefault(); else this.snap('title');
    });
    this.title.addEventListener('input', () => {
      if (this.title.value.includes('\n')) this.title.value = this.title.value.replace(/\s*\n\s*/g, ' ');
      this.fit(); this.changed();
    });
    this.title.addEventListener('keydown', e => {
      const end = this.title.selectionStart === this.title.value.length;
      if (e.isComposing || e.metaKey || e.ctrlKey || !(e.key === 'Enter' || (e.key === 'ArrowDown' && end) || (e.key === 'Tab' && !e.shiftKey))) return;
      e.preventDefault();
      this.ed.root.focus();
      this.ed.caret(this.ed.root.firstElementChild, 0);
    });
    if (!FITS) new ResizeObserver(() => this.fit()).observe(this.root);
    panes.set(this.id, this);
    pd.el.append(this.root);
    this.show(note);
  }
  show(note) {
    this.note = note;
    this.title.value = note.title;
    this.ed.blocks = note.blocks;
    this.scroll.scrollTop = 0;
    this.fit();
  }
  fit() { if (!FITS) { this.title.style.height = 'auto'; this.title.style.height = this.title.scrollHeight + 'px'; } }
  place(r) {
    this.frame(r);
    this.scroll.style.width = r.w - 2 + 'px'; // der Text bricht nur einmal um, nicht in jedem Bild der Bewegung
  }
  frame({ x, y, w, h }) { Object.assign(this.root.style, { translate: `${x}px ${y}px`, width: w + 'px', height: h + 'px' }); }
  focusTitle() { this.title.focus(); this.title.setSelectionRange(this.title.value.length, this.title.value.length); }
  focus() {
    if (this.root.contains(document.activeElement)) return;
    if (isBlank(this.note) && !this.dirty) return this.focusTitle();
    const y = this.scroll.scrollTop;
    this.ed.caretEnd();
    this.scroll.scrollTop = y;
  }

  changed() { this.dirty = true; saveSoon(); }
  read() { this.note.title = this.title.value; this.note.blocks = this.ed.blocks; }

  // Widerrufen: Zustände des ganzen Zettels, schnelles Tippen wird zusammengefasst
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
  if (any) { drawTabs(); drawList(); }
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
  const pack = pd => ({ id: pd.id, tree: Layout.map(pd.tree, l => {
    if (!l.pane) return { note: l.note };
    const p = panes.get(l.pane);
    return { note: p.note.id, active: p === pd.active || undefined };
  }) });
  return send('state', { json: JSON.stringify({ sidebar, tabs, current: pad.id, pads: [...pads.values()].map(pack) }) });
}
// Leere, nie benutzte Zettel verschwinden beim Verlassen wieder.
function leave(p) {
  flush();
  if (isBlank(p.note)) { if (p.note.saved) send('trash', { id: p.note.id }); notes.delete(p.note.id); history.delete(p.note.id); }
}

// ---- Anordnung zeichnen ----
// Die Zettel schweben frei auf der Fläche; hier bekommt jeder seine Position, CSS lässt ihn hingleiten.
let geo = { rects: new Map(), gaps: [] };
const box = () => ({ x: GAP, y: GAP, w: $('work').clientWidth - 2 * GAP, h: $('work').clientHeight - 2 * GAP });
function arrange({ tree = pad.tree, still = false, except } = {}) {
  const g = Layout.measure(tree, box(), GAP);
  if (still) $('work').classList.add('still');
  for (const [id, r] of g.rects) if (id !== except) panes.get(id)?.place(r);
  if (still) { void $('work').offsetWidth; $('work').classList.remove('still'); }
  return g;
}
function settle(opts) { closeLane(); geo = arrange(opts); saveSoon(); }
// Neuer Zettel taucht an seinem Platz auf, die anderen rutschen zur Seite.
function appear(p) {
  p.root.classList.add('fresh');
  const r = Layout.measure(pad.tree, box(), GAP).rects.get(p.id);
  p.root.style.transition = 'none';
  p.place(r); void p.root.offsetWidth;
  p.root.style.transition = '';
  p.root.classList.remove('fresh');
}

function activate(p) {
  if (active === p) return;
  active?.root.classList.remove('active');
  active = p.pad.active = p;
  p.used = Date.now();
  p.root.classList.add('active');
  drawList();
  saveSoon();
}

// ---- Zettel ----
function addZettel(note, side, target) {
  const p = new Pane(note, pad);
  pad.tree = Layout.add(pad.tree, { pane: p.id }, side, target?.id);
  appear(p); settle(); activate(p); p.focus(); drawTabs();
  return p;
}
// Neben den aktiven Zettel, wenn dort Platz ist, sonst neben den größten.
function newZettel() {
  const size = p => geo.rects.get(p.id) || { w: 0, h: 0 };
  const list = Layout.ids(pad.tree).map(id => panes.get(id)).sort((a, b) => size(b).w * size(b).h - size(a).w * size(a).h);
  for (const p of [active, ...list]) {
    const { w, h } = size(p);
    if (w >= 440 && w >= h * .9) return addZettel(newNote(), 'right', p);
    if (h >= 280) return addZettel(newNote(), 'bottom', p);
    if (w >= 440) return addZettel(newNote(), 'right', p);
  }
  return addZettel(newNote(), size(list[0]).w > size(list[0]).h ? 'right' : 'bottom', list[0]);
}
// Zettel vom Block nehmen, ohne die Notiz anzurühren
function lift(p) {
  panes.delete(p.id);
  p.root.remove();
  p.pad.tree = Layout.drop(p.pad.tree, l => l.pane === p.id);
  if (p.pad.active === p) p.pad.active = Layout.ids(p.pad.tree).map(id => panes.get(id)).sort((a, b) => (b.used || 0) - (a.used || 0))[0] || null;
  if (active === p) active = null;
}
function closePane(p = active) {
  if (!p.pad.tree.kids) return closePad(p.pad);
  leave(p);
  lift(p);
  if (p.pad === pad && !active) { activate(pad.active); active.focus(); }
  settle(); drawTabs(); drawList();
}
// Zettel öffnen: dort, wo er liegt, sonst als eigener Block
function openNote(note) {
  let p = paneOf(note);
  if (!p) {
    const home = [...pads.values()].find(pd => !pd.el && notesOf(pd).includes(note));
    if (home) openPad(home);
    else if (!pad.tree.kids && isBlank(active.note) && !active.dirty) {
      leave(active); active.show(note); flush();
    } else openPad({ id: uid(), tree: { note: note.id } });
    p = paneOf(note);
  }
  showPad(p.pad); activate(p); p.focus(); drawTabs(); drawList(); saveSoon();
}

// ---- Blöcke (Tabs) ----
const newPad = () => openPad({ id: uid(), tree: { note: newNote().id } });
function mount(pd) {
  pd.el = div('sheet');
  pd.el.hidden = true;
  $('work').append(pd.el);
  let first = null, act = null;
  const seen = new Set();
  pd.tree = Layout.map(pd.tree, l => {
    const note = !seen.has(l.note) && notes.get(l.note) || newNote();
    seen.add(note.id);
    const p = new Pane(note, pd);
    first ??= p;
    if (l.active) act = p;
    return { pane: p.id };
  });
  pd.active = act || first;
  pads.set(pd.id, pd);
}
function openPad(pd) {
  mount(pd);
  tabs.splice(tabs.indexOf(pad?.id) + 1, 0, pd.id);
  showPad(pd);
}
function showPad(pd) {
  if (pad === pd) return;
  closeLane();
  if (pad?.el) pad.el.hidden = true;
  pad = pd;
  pd.el.hidden = false;
  active = null;
  activate(pd.active);
  settle({ still: true });
  drawTabs(); drawList();
  active.focus();
}
function closePad(pd = pad) {
  const all = Layout.ids(pd.tree).map(id => panes.get(id));
  flush();
  const keep = Layout.map(pd.tree, l => ({ note: panes.get(l.pane).note.id }));
  all.forEach(leave);
  for (const p of all) panes.delete(p.id);
  pd.el.remove(); pd.el = null;
  pd.tree = Layout.drop(keep, l => !notes.has(l.note));
  if (!pd.tree?.kids) pads.delete(pd.id); // ein einzelner Zettel braucht keinen gemerkten Block
  const i = tabs.indexOf(pd.id);
  tabs.splice(i, 1);
  if (pd === pad) {
    active = null; pad = null;
    if (tabs.length) showPad(pads.get(tabs[Math.min(i, tabs.length - 1)]));
    else { newPad(); flush(); send('close'); }
  }
  drawTabs(); drawList(); saveSoon();
}
const stepPad = by => showPad(pads.get(tabs[(tabs.indexOf(pad.id) + by + tabs.length) % tabs.length]));

const tabEls = new Map();
function drawTabs() {
  if (!ready) return;
  for (const [id, el] of tabEls) if (!tabs.includes(id)) { el.remove(); tabEls.delete(id); }
  tabs.forEach((id, i) => {
    const pd = pads.get(id);
    let el = tabEls.get(id);
    if (!el) {
      el = div('tab');
      el.setAttribute('role', 'tab');
      el.dataset.pad = id;
      el.innerHTML = `<span class="name"></span><span class="count"></span><button type="button" class="x" tabindex="-1" title="Block schließen (⇧⌘W)" aria-label="Block schließen">${ICON.x}</button>`;
      el.querySelector('.x').onclick = () => closePad(pads.get(id));
      el.addEventListener('mousedown', e => e.preventDefault());
      el.addEventListener('pointerdown', e => { if (!e.button && !e.target.closest('.x')) { showPad(pads.get(id)); dragTab(e, id); } });
      tabEls.set(id, el);
    }
    if ($('tabs').children[i] !== el) $('tabs').insertBefore(el, $('tabs').children[i] || null);
    // Ein Block heißt wie sein ältester beschriebener Zettel.
    const full = notesOf(pd).filter(n => !isBlank(n)).sort((a, b) => a.created - b.created);
    const name = full.map(nameOf).find(Boolean) || 'Neuer Block', count = Layout.leaves(pd.tree).length;
    el.querySelector('.name').textContent = name;
    el.querySelector('.count').textContent = count > 1 ? count : '';
    el.title = name;
    el.setAttribute('aria-selected', pd === pad);
  });
  sendZones();
}
function dragTab(e, id) {
  const el = tabEls.get(id);
  let x0 = e.clientX, on = false;
  const move = ev => {
    if (!on && Math.abs(ev.clientX - x0) < 5) return;
    on = true; el.classList.add('lift');
    for (let by; (by = Math.sign(ev.clientX - x0));) { // schnelle Bewegungen überspringen auch mehrere Tabs
      const i = tabs.indexOf(id), other = tabEls.get(tabs[i + by]);
      const step = other ? other.offsetWidth + 2 : Infinity;
      if ((ev.clientX - x0) * by < step / 2 + 4) break;
      [tabs[i], tabs[i + by]] = [tabs[i + by], tabs[i]];
      by > 0 ? other.after(el) : other.before(el);
      x0 += step * by;
      other.animate([{ translate: `${(el.offsetWidth + 2) * by}px 0` }, { translate: '0 0' }], { duration: 180, easing: 'ease-out' });
    }
    el.style.translate = ev.clientX - x0 + 'px 0';
  };
  track(move, () => {
    el.classList.remove('lift');
    if (on) el.animate([{ translate: el.style.translate }, { translate: '0 0' }], { duration: 160, easing: 'ease-out' });
    el.style.translate = '';
    saveSoon();
  });
}
// Freie Stellen der oberen Leiste an Swift melden: dort lässt sich das Fenster verschieben.
function sendZones() {
  const from = $('toggle').getBoundingClientRect().right + 6;
  send('zones', { zones: [...document.querySelectorAll('.free')].map(f => f.getBoundingClientRect()).filter(r => r.right > from && r.width).map(r => [Math.max(from, r.left), r.right]) });
}

// ---- Maus verfolgen, bis sie losgelassen wird (Esc bricht ab) ----
let tracking = null;
function track(move, up) {
  tracking?.(false); // ging ein Loslassen verloren, beendet der nächste Klick die alte Bewegung
  const end = ok => {
    tracking = null;
    removeEventListener('pointermove', move); removeEventListener('pointerup', done); removeEventListener('pointercancel', stop); removeEventListener('keydown', esc, true);
    up(ok);
  };
  const done = ev => { move(ev); end(true); }, stop = () => end(false); // die letzte Position zählt, auch bei sehr schnellem Ziehen
  const esc = ev => { if (ev.key === 'Escape') { ev.preventDefault(); ev.stopPropagation(); stop(); } };
  addEventListener('pointermove', move); addEventListener('pointerup', done); addEventListener('pointercancel', stop); addEventListener('keydown', esc, true);
  tracking = end;
}

// ---- Zettel ziehen ----
// Der Zettel löst sich von der Fläche und folgt der Maus, die übrigen füllen den Platz. Erst wo man ihn woanders ansetzt,
// rücken sie auseinander, und zwar genau dahin, wo sie beim Loslassen liegen.
function dragZettel(e, { pane, note }) {
  if (e.button) return;
  if (note && paneOf(note)?.pad === pad) pane = paneOf(note);
  const x0 = e.clientX, y0 = e.clientY, home = pad.tree, id = pane ? pane.id : 'neu';
  let on = false, away = !pane, base, still, old, aim = null, plan, over = null, ghost, grab, work, sc;

  const start = () => {
    on = true;
    closeLane();
    document.body.classList.add('dragging');
    work = $('work').getBoundingClientRect();
    // Grundlage zum Zielen ist die Anordnung ohne diesen Zettel. Sie bleibt beim Ziehen gleich, deshalb flackert nichts.
    base = pane ? Layout.drop(home, l => l.pane === id) : !home.kids && isBlank(active.note) && !active.dirty ? null : home;
    still = Layout.measure(base, box(), GAP).rects;
    if (pane) {
      const r = old = geo.rects.get(id);
      grab = note ? [r.w / 2, 14] : [x0 - work.left - r.x, y0 - work.top - r.y];
      sc = Math.min(1, 300 / r.w, 240 / r.h);
      pane.root.style.transformOrigin = `${grab[0]}px ${grab[1]}px`;
      pane.root.classList.add('lift');
      pane.root.style.scale = sc;
    } else {
      ghost = Object.assign(div(''), { id: 'ghost', textContent: nameOf(note) || 'Ohne Überschrift' });
      document.body.append(ghost);
    }
  };
  const target = (x, y) => {
    const px = x - work.left, py = y - work.top;
    if (px < 0 || py < 0 || px > work.width || py > work.height) return null;
    if (!base) return pane ? null : { key: 'allein' };
    const pick = (o, keep) => Object.entries(o).map(([k, v]) => [k, k === keep ? v - .06 : v]).sort((a, b) => a[1] - b[1])[0];
    if (base.kids) { // ganz am Rand: über die volle Höhe bzw. Breite
      const [side, d] = pick({ left: px, right: work.width - px, top: py, bottom: work.height - py });
      if (d < 26) return { side, key: side };
    }
    let best = null, near = Infinity;
    for (const [k, r] of still) {
      const d = Math.hypot(Math.max(r.x - px, 0, px - r.x - r.w), Math.max(r.y - py, 0, py - r.y - r.h));
      if (d < near) { near = d; best = [k, r]; }
    }
    const [k, r] = best;
    const [side] = pick({ left: (px - r.x) / r.w, right: (r.x + r.w - px) / r.w, top: (py - r.y) / r.h, bottom: (r.y + r.h - py) / r.h }, aim?.target === k && aim.side);
    return { side, target: k, key: side + k };
  };
  const withIt = at => {
    const t = Layout.add(base, { pane: id }, at.side, at.target);
    return Layout.shape(t) === Layout.shape(home) ? home : t; // alter Platz, alte Größen
  };
  const preview = () => {
    plan = aim ? withIt(aim) : base;
    const { rects } = arrange({ tree: plan, except: id });
    const r = rects.get(id), slot = $('slot');
    slot.hidden = !r;
    if (r) Object.assign(slot.style, { translate: `${r.x}px ${r.y}px`, width: r.w + 'px', height: r.h + 'px' });
  };
  const move = ev => {
    if (!on) {
      if (Math.hypot(ev.clientX - x0, ev.clientY - y0) < 4) return;
      start();
    }
    if (pane) pane.root.style.translate = `${ev.clientX - work.left - grab[0]}px ${ev.clientY - work.top - grab[1]}px`;
    else ghost.style.translate = `${ev.clientX}px ${ev.clientY}px`;
    const at = document.elementFromPoint(ev.clientX, ev.clientY);
    let tab = at?.closest('.tab, #newpad') || null;
    if (tab?.dataset.pad === pad.id || (tab?.id === 'newpad' && pane && !base)) tab = null;
    let next = tab ? null : target(ev.clientX, ev.clientY);
    // Über seinem alten Platz geht keine Lücke auf, solange der Zettel noch nirgends sonst angesetzt war.
    if (next && !away) {
      const x = ev.clientX - work.left, y = ev.clientY - work.top;
      away = (x < old.x || x > old.x + old.w || y < old.y || y > old.y + old.h) && withIt(next) !== home;
      if (!away) next = null;
    }
    if (tab === over && next?.key === aim?.key && plan !== undefined) return;
    over?.classList.remove('over'); tab?.classList.add('over');
    over = tab; aim = next;
    preview();
  };
  track(move, ok => {
    if (!on) return;
    document.body.classList.remove('dragging');
    $('slot').hidden = true;
    ghost?.remove();
    over?.classList.remove('over');
    if (pane) {
      pane.root.classList.replace('lift', 'land');
      void pane.root.offsetWidth;
      pane.root.style.scale = '';
      setTimeout(() => { pane.root.classList.remove('land'); pane.root.style.transformOrigin = ''; }, 300);
    }
    muteClick();
    if (!ok || (!aim && !over)) return settle();
    if (over) return toPad(over.dataset.pad, pane, note);
    if (pane) { pad.tree = plan; settle(); activate(pane); pane.focus(); return; }
    if (!base) { leave(active); lift(active); }
    fetchNote(note);
    const p = new Pane(note, pad);
    pad.tree = Layout.map(plan, l => l.pane === 'neu' ? { pane: p.id } : l);
    appear(p); settle(); activate(p); p.focus(); drawTabs(); drawList();
  });
}
// Der Klick, der auf das Ziehen folgt, soll nichts öffnen.
function muteClick() {
  const mute = ev => ev.stopPropagation();
  addEventListener('click', mute, true);
  setTimeout(() => removeEventListener('click', mute, true));
}
// Notiz aus dem Block lösen, in dem sie bisher lag (offen im Hintergrund oder zu)
function fetchNote(note) {
  const p = paneOf(note);
  if (p) {
    flush(); lift(p);
    if (!p.pad.tree) { p.pad.el.remove(); pads.delete(p.pad.id); tabs = tabs.filter(t => t !== p.pad.id); }
    return;
  }
  for (const pd of pads.values()) {
    if (pd.el || !notesOf(pd).includes(note)) continue;
    pd.tree = Layout.drop(pd.tree, l => l.note === note.id);
    if (!pd.tree?.kids) pads.delete(pd.id);
  }
}
// Zettel auf einem anderen Tab (oder auf dem Plus) fallen lassen
function toPad(id, pane, note) {
  flush();
  note ??= pane.note;
  fetchNote(note);
  if (pane && pad.tree) { if (!active) activate(pad.active); settle(); }
  const to = pads.get(id);
  if (!to) return openPad({ id: uid(), tree: { note: note.id } });
  if (!pad.tree) { pad = null; active = null; }
  showPad(to);
  addZettel(note, 'right');
}

// ---- Ränder: Zettel rücken beiseite und zeigen ein Plus, an Fugen lässt sich die Größe ziehen ----
const LANE = 40; // so breit wird eine Gasse: genug Luft um das Plus
let lane = null, laneTimer = 0;
function spotAt(x, y) {
  for (const g of geo.gaps) if (x >= g.x - 1 && x <= g.x + g.w + 1 && y >= g.y - 1 && y <= g.y + g.h + 1) return { gap: g, key: 'g' + g.x + '/' + g.y };
  let best = null, near = Infinity;
  for (const [id, r] of geo.rects) {
    const dx = Math.max(r.x - x, 0, x - r.x - r.w), dy = Math.max(r.y - y, 0, y - r.y - r.h), d = Math.hypot(dx, dy);
    if (!d) return null;
    if (d < near) { near = d; best = { pane: panes.get(id), rect: r, side: dx > dy ? (x < r.x ? 'left' : 'right') : (y < r.y ? 'top' : 'bottom') }; }
  }
  if (best) best.key = best.side + best.pane.id;
  return best;
}
// Bleibt offen, solange die Maus in der aufgeschobenen Gasse ist
function inLane(x, y) {
  const m = (LANE - GAP) / 2 + 1, e = LANE - GAP;
  if (lane.gap) { const g = lane.gap, row = g.node.dir === 'row'; return x >= g.x - (row ? m : 0) && x <= g.x + g.w + (row ? m : 0) && y >= g.y - (row ? 0 : m) && y <= g.y + g.h + (row ? 0 : m); }
  const r = lane.rect, s = lane.side;
  if (s === 'left') return x < r.x + e && y >= r.y && y <= r.y + r.h;
  if (s === 'right') return x > r.x + r.w - e && x < r.x + r.w + GAP + 1 && y >= r.y && y <= r.y + r.h;
  if (s === 'top') return y < r.y + e && x >= r.x && x <= r.x + r.w;
  return y > r.y + r.h - e && y < r.y + r.h + GAP + 1 && x >= r.x && x <= r.x + r.w;
}
function openLane(spot, x, y) {
  lane = spot;
  const mid = (v, a, len) => Math.min(a + len - 18, Math.max(a + 18, v));
  let cx, cy;
  // Der Zettel weicht an dieser Seite zurück, alle anderen Seiten bleiben liegen.
  const recede = (id, side, by) => {
    const { x, y, w, h } = geo.rects.get(id);
    panes.get(id).frame({ left: { x: x + by, y, w: w - by, h }, right: { x, y, w: w - by, h }, top: { x, y: y + by, w, h: h - by }, bottom: { x, y, w, h: h - by } }[side]);
  };
  if (spot.gap) {
    const g = spot.gap, row = g.node.dir === 'row', by = (LANE - GAP) / 2, near = (a, b) => Math.abs(a - b) < 1;
    for (const id of Layout.ids(g.node.kids[g.i - 1])) { const r = geo.rects.get(id); if (near(row ? r.x + r.w : r.y + r.h, row ? g.x : g.y)) recede(id, row ? 'right' : 'bottom', by); }
    for (const id of Layout.ids(g.node.kids[g.i])) { const r = geo.rects.get(id); if (near(row ? r.x : r.y, row ? g.x + g.w : g.y + g.h)) recede(id, row ? 'left' : 'top', by); }
    cx = row ? g.x + g.w / 2 : mid(x, g.x, g.w); cy = row ? mid(y, g.y, g.h) : g.y + g.h / 2;
  } else {
    const r = spot.rect, off = LANE / 2 - GAP; // Mitte zwischen Fensterrand und zurückgewichenem Zettel
    recede(spot.pane.id, spot.side, LANE - GAP);
    cx = { left: r.x + off, right: r.x + r.w - off }[spot.side] ?? mid(x, r.x, r.w);
    cy = { top: r.y + off, bottom: r.y + r.h - off }[spot.side] ?? mid(y, r.y, r.h);
  }
  $('plus').style.translate = `${cx - 11}px ${cy - 11}px`;
  $('plus').classList.add('on');
}
function closeLane() {
  clearTimeout(laneTimer); laneTimer = 0;
  $('plus').classList.remove('on');
  $('work').style.cursor = '';
  if (!lane) return;
  lane = null;
  for (const [id, r] of geo.rects) panes.get(id)?.place(r);
}
let waiting = null;
$('work').addEventListener('pointermove', e => {
  if (e.buttons || document.body.classList.contains('dragging')) return;
  const w = $('work').getBoundingClientRect(), x = e.clientX - w.left, y = e.clientY - w.top;
  if (lane && inLane(x, y)) return;
  const spot = spotAt(x, y);
  if (lane) closeLane();
  $('work').style.cursor = !spot?.gap ? '' : spot.gap.node.dir === 'row' ? 'col-resize' : 'row-resize';
  if (spot?.key === waiting?.key && laneTimer) { Object.assign(waiting, { x, y }); return; }
  clearTimeout(laneTimer); laneTimer = 0;
  waiting = spot && { key: spot.key, x, y };
  if (spot) laneTimer = setTimeout(() => { laneTimer = 0; openLane(spot, waiting.x, waiting.y); }, 110);
});
$('work').addEventListener('pointerleave', () => { if (!document.body.className.includes('resize')) closeLane(); });
$('work').addEventListener('pointerdown', e => {
  if (e.button || e.target.closest('.pane')) return;
  const w = $('work').getBoundingClientRect(), plus = !!e.target.closest('#plus');
  const spot = lane || spotAt(e.clientX - w.left, e.clientY - w.top);
  if (spot?.gap) resize(e, spot.gap, plus);
  else if (spot && plus) track(() => {}, ok => { if (ok) addZettel(newNote(), spot.side, spot.pane); });
});
$('work').addEventListener('mousedown', e => { if (!e.target.closest('.pane')) e.preventDefault(); });
// Fuge ziehen ändert die Größe; nur auf das Plus geklickt legt einen Zettel an.
function resize(e, { node, i, room }, plus) {
  const row = node.dir === 'row', from = row ? e.clientX : e.clientY, a = node.sizes[i - 1], sum = a + node.sizes[i];
  const lo = Math.min(Layout.min(node.kids[i - 1], node.dir, GAP) / room, sum / 2), hi = sum - Math.min(Layout.min(node.kids[i], node.dir, GAP) / room, sum / 2);
  let on = false;
  track(ev => {
    const d = (row ? ev.clientX : ev.clientY) - from;
    if (!on) {
      if (Math.abs(d) < 3) return;
      on = true; closeLane();
      document.body.classList.add('resize-' + node.dir);
      $('work').classList.add('still');
    }
    const s = Math.min(hi, Math.max(lo, a + d / room));
    node.sizes[i - 1] = s; node.sizes[i] = sum - s;
    geo = arrange();
  }, ok => {
    document.body.classList.remove('resize-' + node.dir);
    $('work').classList.remove('still');
    if (!on) {
      if (!ok || !plus) return;
      const p = new Pane(newNote(), pad);
      Layout.squeeze(node, i, { pane: p.id });
      appear(p); settle(); activate(p); p.focus(); drawTabs();
      return;
    }
    if (!ok) { node.sizes[i - 1] = a; node.sizes[i] = sum - a; }
    settle();
  });
}

// ---- Seitenleiste: alle Zettel, die eines Blocks gehören sichtbar zusammen ----
function drawList() {
  if (!ready) return;
  const left = new Set([...notes.values()].filter(n => !isBlank(n)));
  const groups = [];
  for (const pd of pads.values()) {
    const g = notesOf(pd).filter(n => left.has(n));
    if (g.length < 2) continue;
    g.forEach(n => left.delete(n));
    groups.push(g);
  }
  for (const n of left) groups.push([n]);
  const last = g => Math.max(...g.map(n => n.updated));
  groups.sort((a, b) => last(b) - last(a));
  const day = new Date(); day.setHours(0, 0, 0, 0);
  const when = t => t >= +day ? 'Heute' : t >= +day - 864e5 ? 'Gestern' : t >= +day - 7 * 864e5 ? 'Letzte 7 Tage' : 'Älter';
  const row = n => {
    const el = div('item' + (active?.note === n ? ' active' : '')), open = document.createElement('button'), del = document.createElement('button');
    open.className = 'open' + (n.title.trim() ? '' : ' untitled');
    open.type = del.type = 'button';
    open.textContent = nameOf(n) || 'Ohne Überschrift';
    open.onclick = () => openNote(n);
    open.onpointerdown = e => dragZettel(e, { note: n });
    del.className = 'del'; del.innerHTML = ICON.bin; del.title = 'In den Papierkorb';
    del.setAttribute('aria-label', `„${open.textContent}“ in den Papierkorb`);
    del.onclick = () => remove(n);
    el.append(open, del);
    return el;
  };
  const out = [];
  let head = '';
  for (const g of groups) {
    const w = when(last(g));
    if (w !== head) { const h = document.createElement('h2'); h.textContent = head = w; out.push(h); }
    if (g.length === 1) out.push(row(g[0]));
    else { const b = div('group'); b.append(...g.map(row)); out.push(b); }
  }
  if (!out.length) { const p = document.createElement('p'); p.textContent = 'Noch keine Zettel.'; out.push(p); }
  $('list').replaceChildren(...out);
}
async function remove(n) {
  await flush();
  const p = paneOf(n);
  if (!p) fetchNote(n);
  else if (p.pad.tree.kids) closePane(p);
  else if (tabs.length > 1) closePad(p.pad);
  else { p.show(newNote()); p.focus(); }
  notes.delete(n.id);
  drawTabs(); drawList(); saveSoon();
  try { await send('trash', { id: n.id }); } catch (e) { notes.set(n.id, n); drawList(); return toast('Löschen hat nicht geklappt: ' + (e.message || e)); }
  toast('Zettel im Papierkorb', 'Zurückholen', () => { notes.set(n.id, n); store(n); openNote(n); });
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
  newZettel,
  newPad,
  closePane: () => closePane(),
  closePad: () => closePad(),
  nextPad: () => stepPad(1),
  prevPad: () => stepPad(-1),
  undo: () => active.step('undo', 'redo'),
  redo: () => active.step('redo', 'undo'),
  mark: () => { active.ed.toggleMark(); showMark(); },
  sidebar: () => { sidebar = !sidebar; document.body.classList.toggle('closed', !sidebar); saveSoon(); },
};
for (const c of ['bold', 'italic', 'underline', 'strikeThrough']) commands[c] = () => active.ed.format(c);
for (const t of TYPES) commands[t.type] = () => active.ed.setType(t.type);

const KEYS = {
  'n': 'newZettel', 'N': 'newPad', 'w': 'closePane', 'W': 'closePad', 'a': 'selectAll', 'b': 'bold', 'i': 'italic', 'u': 'underline', 'S': 'strikeThrough', 'H': 'mark',
  'z': 'undo', 'Z': 'redo', 'y': 'redo', 'alt+0': 'text', 'alt+4': 'todo', 'alt+5': 'bullet', 'alt+6': 'number', 'alt+7': 'callout', 'alt+s': 'sidebar',
};
addEventListener('keydown', e => {
  if (!(e.metaKey || e.ctrlKey) || e.isComposing) return;
  if (/^[1-9]$/.test(e.key) && !e.altKey && !e.shiftKey) { // ⌘1 bis ⌘8, ⌘9 = letzter Block
    const id = e.key === '9' ? tabs.at(-1) : tabs[e.key - 1];
    e.preventDefault();
    return id && showPad(pads.get(id));
  }
  const key = e.altKey ? 'alt+' + e.code.replace(/^(Digit|Key)/, '').toLowerCase() : e.shiftKey ? e.key.toUpperCase() : e.key.toLowerCase();
  const c = KEYS[key];
  if (!c) return;
  e.preventDefault();
  if (!e.repeat || /undo|redo/.test(c)) commands[c]();
});

function showMark() { $('mark').setAttribute('aria-pressed', !!active?.ed.inMark()); }
document.addEventListener('selectionchange', showMark);
for (const id of ['mark', 'toggle', 'newpad']) $(id).onmousedown = e => e.preventDefault(); // Cursor bleibt im Text
$('mark').onclick = () => commands.mark();
$('toggle').onclick = () => commands.sidebar();
$('newpad').onclick = () => newPad();
addEventListener('contextmenu', e => { if (!e.target.closest('.ed, .title')) e.preventDefault(); });
for (const t of ['dragover', 'drop']) addEventListener(t, e => e.preventDefault()); // keine fremden Dateien hineinziehen
addEventListener('dragstart', e => e.preventDefault());
addEventListener('blur', () => flush());

new ResizeObserver(() => { if (ready) { closeLane(); geo = arrange({ still: true }); sendZones(); } }).observe($('work'));

// ---- Start ----
(async () => {
  const data = await send('load');
  document.body.classList.toggle('full', !!data.full);
  for (const s of data.notes) {
    try { const n = JSON.parse(s); if (n.id && Array.isArray(n.blocks)) notes.set(n.id, { title: '', ...n, saved: true }); } catch { /* kaputte Datei überspringen */ }
  }
  let st = {};
  try { st = JSON.parse(data.state) || {}; } catch { /* erster Start */ }
  if (st.sidebar === false) { sidebar = false; document.body.classList.add('closed'); }
  if (st.tree) { st.pads = [{ id: uid(), tree: st.tree }]; st.tabs = [st.pads[0].id]; } // Stand aus 1.0
  const sound = n => {
    if (!n?.kids) return n || {};
    const kids = n.kids.map(sound), ok = n.sizes?.length === kids.length && n.sizes.every(s => s > 0);
    return { dir: n.dir === 'col' ? 'col' : 'row', kids, sizes: ok ? n.sizes : kids.map(() => 1 / kids.length) };
  };
  for (const { id, tree } of st.pads || []) {
    const open = st.tabs?.includes(id), pd = { id, tree: sound(tree) };
    if (!open) { pd.tree = Layout.drop(pd.tree, l => !notes.has(l.note)); if (pd.tree?.kids) pads.set(id, pd); } else mount(pd);
  }
  tabs = (st.tabs || []).filter(id => pads.get(id)?.el);
  ready = true;
  if (tabs.length) showPad(pads.get(st.current)?.el ? pads.get(st.current) : pads.get(tabs[0])); else newPad();
  document.documentElement.dataset.ready = '';
})();

// Im Vollbild blendet macOS die drei Knöpfe aus, dann rückt die obere Leiste nach links.
function full(on) { document.body.classList.toggle('full', on); sendZones(); }
window.easynotes = { cmd: c => commands[c]?.(), flush, full };
