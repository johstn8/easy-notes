'use strict';
// Der Blockeditor: ein contenteditable, dessen Kinder <div class="block" data-type="…"> sind.
const TYPES = [
  { type: 'text', name: 'Text', hint: '', find: 'text absatz' },
  { type: 'todo', name: 'To-Do-Liste', hint: '[]', find: 'to-do todo aufgabe checkbox liste' },
  { type: 'bullet', name: 'Stichpunkte', hint: '-', find: 'stichpunkte punkte bullet liste' },
  { type: 'number', name: 'Aufzählung', hint: '1.', find: 'aufzählung nummeriert zahlen liste' },
  { type: 'callout', name: 'Hervorhebung', hint: '>', find: 'hervorhebung callout box hinweis' },
];
const LIST = { todo: 1, bullet: 1, number: 1 };
const INLINE = { B: 'b', STRONG: 'b', I: 'i', EM: 'i', U: 'u', INS: 'u', S: 's', STRIKE: 's', DEL: 's', MARK: 'mark' };
const ZW = '\u200b'; // unsichtbarer Halter, damit man im leeren <mark> tippen kann
const noZW = s => s.replaceAll(ZW, '');

function makeBlock(type = 'text', { indent = 0, checked = false, content } = {}) {
  const b = document.createElement('div');
  b.className = 'block';
  b.dataset.type = type;
  if (indent && LIST[type]) b.dataset.indent = Math.min(indent, 4);
  if (checked && type === 'todo') b.dataset.checked = '';
  if (content) b.append(content);
  if (!b.hasChildNodes()) b.append(document.createElement('br'));
  return b;
}

// ---- Fremdes HTML (Datei, Zwischenablage) in erlaubte Formatierung übersetzen ----
function importHTML(html) {
  const doc = new DOMParser().parseFromString(html, 'text/html');
  const out = [];
  let cur = null;
  const put = (node, ctx) => {
    if (!cur) { cur = { type: ctx.type, indent: ctx.indent, checked: ctx.checked, content: document.createDocumentFragment() }; out.push(cur); }
    for (const t of ctx.tags) { const e = document.createElement(t); e.append(node); node = e; }
    cur.content.append(node);
  };
  const walk = (node, ctx) => {
    for (const c of node.childNodes) {
      if (c.nodeType === 3) {
        const s = ctx.pre ? c.data : c.data.replace(/[ \t\r\n]+/g, ' ');
        if (s && (cur || s.trim())) put(document.createTextNode(cur ? s : s.trimStart()), ctx);
        continue;
      }
      if (c.nodeType !== 1 || c.hasAttribute('data-skip')) continue;
      const tag = c.tagName;
      if (/^(SCRIPT|STYLE|TEMPLATE|TITLE|NOSCRIPT|SVG|IFRAME|OBJECT)$/i.test(tag)) continue;
      if (tag === 'BR') { if (cur) put(document.createElement('br'), { ...ctx, tags: [] }); continue; }
      if (tag === 'INPUT') { if (c.type === 'checkbox' && !cur) { ctx.type = 'todo'; ctx.checked = c.hasAttribute('checked'); } continue; }
      const next = { ...ctx, tags: [...ctx.tags] };
      const style = c.style;
      if (INLINE[tag] && !(tag === 'B' && /^(normal|400)$/.test(style.fontWeight))) next.tags.unshift(INLINE[tag]);
      else if (tag === 'SPAN') {
        if (+style.fontWeight >= 600 || style.fontWeight === 'bold') next.tags.unshift('b');
        if (style.fontStyle === 'italic') next.tags.unshift('i');
      }
      next.tags = [...new Set(next.tags)];
      if (/^(UL|OL)$/.test(tag)) {
        cur = null;
        walk(c, { ...next, list: tag === 'OL' ? 'number' : 'bullet', depth: (ctx.depth ?? -1) + 1 });
        cur = null;
      } else if (/^(P|DIV|LI|H[1-6]|BLOCKQUOTE|PRE|TR|SECTION|ARTICLE|HEADER|FOOTER|MAIN|TABLE|TBODY|THEAD|DL|DT|DD|FIGURE|ASIDE|NAV|HR)$/.test(tag)) {
        cur = null;
        if (tag === 'PRE') next.pre = true;
        if (tag === 'LI') { next.type = next.list || 'bullet'; next.indent = next.depth || 0; next.checked = false; }
        if (c.dataset.z && TYPES.some(t => t.type === c.dataset.z)) {
          next.type = c.dataset.z; next.indent = +c.dataset.i || 0; next.checked = c.dataset.c === '1'; next.pre = true;
          if (!c.textContent.trim() && !c.querySelector('br')) out.push({ type: next.type, indent: next.indent, checked: next.checked, content: document.createDocumentFragment() });
        }
        walk(c, next);
        cur = null;
      } else walk(c, next);
    }
  };
  walk(doc.body, { type: 'text', indent: 0, checked: false, tags: [], pre: false });
  return out;
}

function importText(text) {
  return text.replace(/\r\n?/g, '\n').replace(/\n+$/, '').split('\n').map(line => {
    const m = line.match(/^([ \t]*)(?:(?:[-*•][ \t]+)?\[([ xX]?)\][ \t]+|([-*•])[ \t]+|(\d+[.)])[ \t]+|(>)[ \t]+)/);
    const b = { type: 'text', indent: 0, checked: false, content: document.createDocumentFragment() };
    if (m) {
      b.type = m[3] ? 'bullet' : m[4] ? 'number' : m[5] ? 'callout' : 'todo';
      b.checked = /x/i.test(m[2] || '');
      b.indent = Math.floor(m[1].replaceAll('\t', '  ').length / 2);
      line = line.slice(m[0].length);
    }
    if (line) b.content.append(line);
    return b;
  });
}

// Gespeicherte Zeile -> DOM, nur mit erlaubten Tags
function inlineFrom(html) {
  const doc = new DOMParser().parseFromString(html || '', 'text/html');
  const copy = from => {
    const f = document.createDocumentFragment();
    for (const c of from.childNodes) {
      if (c.nodeType === 3) { const s = noZW(c.data); if (s) f.append(s); }
      else if (c.nodeType === 1) {
        if (c.tagName === 'BR') f.append(document.createElement('br'));
        else if (/^(SCRIPT|STYLE)$/.test(c.tagName)) continue;
        else {
          const inner = copy(c);
          if (!INLINE[c.tagName]) f.append(inner);
          else if (inner.hasChildNodes()) { const e = document.createElement(INLINE[c.tagName]); e.append(inner); f.append(e); }
        }
      }
    }
    return f;
  };
  return copy(doc.body);
}

// ---- Editor ----
class Editor {
  constructor(root, { onChange, onLeaveTop, beforeChange }) {
    this.root = root;
    this.changed = onChange;
    this.leaveTop = onLeaveTop;
    this.snap = beforeChange;
    root.contentEditable = 'true';
    root.spellcheck = false;
    root.addEventListener('beforeinput', e => this.beforeInput(e));
    root.addEventListener('input', e => this.input(e));
    root.addEventListener('keydown', e => this.keydown(e));
    root.addEventListener('mousedown', e => this.mousedown(e));
    root.addEventListener('copy', e => this.copy(e));
    root.addEventListener('cut', e => { if (this.copy(e)) { this.snap(); this.deleteSel(); this.done(); } });
    root.addEventListener('paste', e => this.paste(e));
    root.addEventListener('compositionend', () => setTimeout(() => this.done()));
    root.addEventListener('blur', () => Menu.hide());
  }

  // -- Inhalt --
  set blocks(list) {
    this.root.replaceChildren(...(list.length ? list : [{}]).map(b => makeBlock(TYPES.some(t => t.type === b.type) ? b.type : 'text', { indent: b.indent, checked: b.checked, content: inlineFrom(b.html) })));
    this.renumber();
  }
  get blocks() {
    return [...this.root.children].map(b => {
      const tmp = document.createElement('div');
      if (!this.isEmpty(b)) tmp.append(inlineFrom(b.innerHTML));
      const o = { type: b.dataset.type, html: tmp.innerHTML };
      if (b.dataset.indent) o.indent = +b.dataset.indent;
      if ('checked' in b.dataset) o.checked = true;
      return o;
    });
  }
  isEmpty(b) { return !noZW(b.textContent) && b.querySelectorAll('br').length < 2; }

  // -- Auswahl --
  blockOf(n) { while (n && n.parentNode !== this.root) n = n.parentNode; return n; }
  textTo(b, node, off) {
    const r = document.createRange();
    r.setStart(b, 0); r.setEnd(node, off);
    const f = r.cloneContents();
    f.querySelectorAll('br').forEach(x => x.replaceWith('\n'));
    return f.textContent;
  }
  // Auswahl mit Start-/Endblock; ein Ende ganz am Anfang des Folgeblocks (Dreifachklick) zählt nicht mit.
  sel() {
    const s = getSelection(), root = this.root;
    if (!s.rangeCount || !root.firstChild) return null;
    const r = s.getRangeAt(0);
    if (!root.contains(r.startContainer) || !root.contains(r.endContainer)) return null;
    let sn = r.startContainer, so = r.startOffset, en = r.endContainer, eo = r.endOffset;
    const last = root.lastElementChild;
    if (sn === root) { const b = root.children[so]; sn = b || last; so = b ? 0 : last.childNodes.length; }
    if (en === root) { const b = root.children[eo - 1]; en = b || root.firstElementChild; eo = b ? b.childNodes.length : 0; }
    const sb = this.blockOf(sn);
    let eb = this.blockOf(en);
    if (r.collapsed) { en = sn; eo = so; eb = sb; }
    else if (sb !== eb && !noZW(this.textTo(eb, en, eo))) { eb = eb.previousElementSibling; en = eb; eo = eb.childNodes.length; }
    const range = document.createRange();
    range.setStart(sn, so); range.setEnd(en, eo);
    const blocks = [];
    for (let b = sb; b; b = b.nextElementSibling) { blocks.push(b); if (b === eb) break; }
    return { range, sb, eb, blocks, collapsed: range.collapsed };
  }
  atStart(s) { return s.collapsed && !noZW(this.textTo(s.sb, s.range.startContainer, s.range.startOffset)); }
  atEnd(s) {
    const r = document.createRange();
    r.selectNodeContents(s.sb); r.setStart(s.range.endContainer, s.range.endOffset);
    return s.collapsed && !noZW(r.toString());
  }
  caret(node, off = 0) { getSelection().collapse(node, off); }
  caretEnd(b = this.root.lastElementChild) {
    this.root.focus({ preventScroll: true });
    if (this.isEmpty(b)) return this.caret(b, 0);
    const r = document.createRange(); r.selectNodeContents(b); r.collapse(false);
    getSelection().removeAllRanges(); getSelection().addRange(r);
  }
  // Auswahl als [Block, Zeichen] merken, damit sie Umbauten am DOM übersteht
  save() {
    const s = getSelection();
    if (!s.rangeCount || !this.root.contains(s.anchorNode) || !this.root.contains(s.focusNode)) return null;
    const pos = (n, o) => {
      if (n === this.root) { const b = n.children[o]; return b ? [o, 0] : [n.children.length - 1, Infinity]; }
      const b = this.blockOf(n);
      return [[...this.root.children].indexOf(b), this.textTo(b, n, o).length];
    };
    return [pos(s.anchorNode, s.anchorOffset), pos(s.focusNode, s.focusOffset)];
  }
  restore(saved) {
    if (!saved) return;
    const find = ([i, o]) => {
      const b = this.root.children[Math.min(i, this.root.children.length - 1)];
      const w = document.createTreeWalker(b, NodeFilter.SHOW_ALL, n => n.nodeType === 3 || n.tagName === 'BR' ? 1 : 3);
      while (w.nextNode()) {
        const n = w.currentNode, len = n.nodeType === 3 ? n.length : 1;
        if (n.nodeType === 3 && o <= len) return [n, o];
        if (n.nodeType === 1 && !o) return [n.parentNode, [...n.parentNode.childNodes].indexOf(n)];
        o -= len;
      }
      return [b, this.isEmpty(b) ? 0 : b.childNodes.length];
    };
    const a = find(saved[0]), f = find(saved[1]);
    getSelection().setBaseAndExtent(a[0], a[1], f[0], f[1]);
  }

  // -- Aufräumen nach jeder Änderung --
  done() {
    const root = this.root, s = getSelection();
    // Umbauten des Browsers rückgängig machen: alles muss in .block liegen, nur erlaubte Tags.
    const stray = [...root.childNodes].some(n => !n.classList?.contains('block'));
    const bad = root.querySelector('.block .block, .block div, .block p, span, font, strong, em, strike, [style]');
    if (stray || bad || !root.firstChild) {
      const keep = s.rangeCount && [s.anchorNode, s.anchorOffset, s.focusNode, s.focusOffset];
      let run = null;
      for (const n of [...root.childNodes]) {
        if (n.classList?.contains('block')) { run = null; continue; }
        if (/^(DIV|P)$/.test(n.tagName)) { const b = makeBlock('text', { content: document.createTextNode('') }); b.replaceChildren(...n.childNodes); n.replaceWith(b); run = null; continue; }
        if (!run) { run = makeBlock(); run.replaceChildren(); n.before(run); }
        run.append(n);
      }
      for (const n of root.querySelectorAll('.block .block, .block div, .block p, span, font')) n.replaceWith(...n.childNodes);
      for (const n of root.querySelectorAll('strong, em, strike')) { const e = document.createElement(INLINE[n.tagName]); e.append(...n.childNodes); n.replaceWith(e); }
      root.querySelectorAll('[style]').forEach(n => n.removeAttribute('style'));
      if (!root.firstChild) root.append(makeBlock());
      if (keep && root.contains(keep[0]) && keep[0] !== root && root.contains(keep[2])) s.setBaseAndExtent(...keep);
      else if (document.activeElement === root) this.caretEnd();
    }
    for (const b of root.children) if (!b.textContent && !b.querySelector('br')) b.replaceChildren(document.createElement('br'));
    const n = s.anchorNode;
    if (s.isCollapsed && n?.nodeType === 3 && root.contains(n) && n.length > 1 && n.data.includes(ZW)) {
      const o = noZW(n.data.slice(0, s.anchorOffset)).length;
      n.data = noZW(n.data) || ZW;
      this.caret(n, Math.min(o || (n.data === ZW ? 1 : 0), n.length));
    }
    this.renumber();
    this.changed();
  }
  renumber() {
    const c = [];
    for (const b of this.root.children) {
      const d = +b.dataset.indent || 0;
      if (b.dataset.type === 'number') { c.length = d + 1; c[d] = (c[d] || 0) + 1; if (b.dataset.n != c[d]) b.dataset.n = c[d]; }
      else c.length = LIST[b.dataset.type] ? d : 0;
    }
    this.root.classList.toggle('blank', this.root.children.length === 1 && this.isEmpty(this.root.firstElementChild));
  }

  // -- Grundoperationen --
  deleteSel() {
    const s = this.sel();
    if (!s || s.collapsed) return false;
    const at = this.textTo(s.sb, s.range.startContainer, s.range.startOffset).length;
    const i = [...this.root.children].indexOf(s.sb);
    if (s.sb === s.eb) s.range.deleteContents();
    else {
      const tail = document.createRange();
      tail.selectNodeContents(s.eb); tail.setStart(s.range.endContainer, s.range.endOffset);
      const rest = tail.extractContents();
      const head = document.createRange();
      head.selectNodeContents(s.sb); head.setStart(s.range.startContainer, s.range.startOffset);
      head.deleteContents();
      s.blocks.slice(1).forEach(b => b.remove());
      if (noZW(rest.textContent)) s.sb.append(rest);
    }
    this.clean(s.sb);
    this.restore([[i, at], [i, at]]);
    return true;
  }
  // leere Formatierungen entfernen, gleiche Nachbarn verbinden
  clean(b) {
    for (const e of [...b.querySelectorAll('b,i,u,s,mark')].reverse()) if (!e.textContent && !e.querySelector('br')) e.remove();
    for (const e of b.querySelectorAll('mark')) while (e.nextSibling?.tagName === 'MARK') { e.append(...e.nextSibling.childNodes); e.nextSibling.remove(); }
    b.normalize();
    if (!b.hasChildNodes()) b.append(document.createElement('br'));
  }
  merge(into, from) {
    const i = [...this.root.children].indexOf(into);
    if (this.isEmpty(into)) into.replaceChildren();
    const at = this.textTo(into, into, into.childNodes.length).length;
    if (!this.isEmpty(from)) into.append(...from.childNodes);
    from.remove();
    this.clean(into);
    this.restore([[i, at], [i, at]]);
  }
  split() {
    this.deleteSel();
    const s = this.sel(), b = s.sb, d = b.dataset;
    if (this.isEmpty(b) && d.type !== 'text') {
      if (+d.indent) this.indent([b], -1); else this.retype(b, 'text');
      return;
    }
    const opts = { indent: +d.indent || 0 };
    if (this.atStart(s) && !this.isEmpty(b)) { b.before(makeBlock(d.type, opts)); return; }
    const r = document.createRange();
    r.selectNodeContents(b); r.setStart(s.range.startContainer, s.range.startOffset);
    const rest = r.extractContents();
    const nb = makeBlock(d.type, { ...opts, content: noZW(rest.textContent) ? rest : null });
    b.after(nb);
    this.clean(b); this.clean(nb);
    this.caret(nb, 0);
    nb.scrollIntoView({ block: 'nearest' });
  }
  lineBreak() {
    const s = this.sel(), br = document.createElement('br'), rest = document.createRange();
    s.range.insertNode(br);
    rest.selectNodeContents(s.sb); rest.setStartAfter(br);
    // am Blockende braucht die neue Zeile einen Platzhalter, sonst ist sie unsichtbar
    if (!noZW(rest.toString()) && !rest.cloneContents().querySelector('br')) br.after(document.createElement('br'));
    this.caret(br.parentNode, [...br.parentNode.childNodes].indexOf(br) + 1);
  }
  retype(b, type) {
    b.dataset.type = type;
    delete b.dataset.checked; delete b.dataset.n;
    if (!LIST[type]) delete b.dataset.indent;
  }
  indent(blocks, by) {
    for (const b of blocks) {
      if (!LIST[b.dataset.type]) continue;
      const prev = b.previousElementSibling;
      const max = prev && LIST[prev.dataset.type] ? Math.min(4, (+prev.dataset.indent || 0) + 1) : 0;
      const d = by > 0 ? Math.min((+b.dataset.indent || 0) + 1, max) : (+b.dataset.indent || 0) - 1;
      if (d > 0) b.dataset.indent = d; else delete b.dataset.indent;
    }
  }

  // -- Befehle --
  setType(type) {
    const s = this.sel();
    if (!s) return;
    this.snap();
    const keep = this.save();
    const to = s.blocks.every(b => b.dataset.type === type) ? 'text' : type;
    s.blocks.forEach(b => { if (b.dataset.type !== to) this.retype(b, to); });
    this.restore(keep);
    this.done();
  }
  format(cmd) {
    if (!this.sel()) return;
    this.snap();
    document.execCommand('styleWithCSS', false, false);
    document.execCommand(cmd);
    this.done();
  }
  inMark() {
    const s = getSelection();
    return s.rangeCount && this.root.contains(s.anchorNode) ? (s.anchorNode.nodeType === 1 ? s.anchorNode : s.anchorNode.parentElement).closest('mark') : null;
  }
  toggleMark() {
    const s = this.sel();
    if (!s) return;
    this.snap();
    if (s.collapsed) {
      const m = this.inMark(), z = document.createTextNode(ZW);
      if (m) {
        const r = document.createRange();
        r.selectNodeContents(m); r.setStart(s.range.startContainer, s.range.startOffset);
        if (noZW(r.toString())) { const keep = this.save(); m.replaceWith(...m.childNodes); this.restore(keep); this.done(); return; }
        m.after(z); // am Ende der Markierung: normal weiterschreiben
      } else {
        const e = document.createElement('mark');
        e.append(z);
        if (this.isEmpty(s.sb)) s.sb.replaceChildren(e); else s.range.insertNode(e);
      }
      this.caret(z, 1);
      this.renumber();
      return;
    }
    const keep = this.save(), parts = [], { startContainer: sn, startOffset: so, endContainer: en, endOffset: eo } = s.range;
    for (const b of s.blocks) {
      const w = document.createTreeWalker(b, NodeFilter.SHOW_TEXT);
      while (w.nextNode()) {
        const n = w.currentNode;
        if (!s.range.intersectsNode(n)) continue;
        const from = n === sn ? so : 0, to = n === en ? eo : n.length;
        if (from < to) parts.push([n, from, to]);
      }
    }
    const texts = parts.map(([n, from, to]) => { if (to < n.length) n.splitText(to); return from ? n.splitText(from) : n; });
    if (texts.every(t => t.parentElement.closest('mark'))) {
      for (const t of texts) {
        const m = t.parentElement.closest('mark'), r = document.createRange();
        const peel = after => {
          if (after) { r.setStartAfter(t); r.setEnd(m, m.childNodes.length); } else { r.setStart(m, 0); r.setEndBefore(t); }
          const f = r.extractContents();
          if (!f.textContent) return;
          const c = m.cloneNode(false); c.append(f);
          after ? m.after(c) : m.before(c);
        };
        peel(true); peel(false);
        m.replaceWith(...m.childNodes);
      }
    } else for (const t of texts) if (!t.parentElement.closest('mark')) { const m = document.createElement('mark'); t.replaceWith(m); m.append(t); }
    s.blocks.forEach(b => this.clean(b));
    this.restore(keep);
    this.done();
  }

  // -- Ereignisse --
  mousedown(e) {
    const b = e.target;
    if (e.button || b.dataset?.type !== 'todo' || e.clientX - b.getBoundingClientRect().left > 24) return;
    e.preventDefault();
    this.check(b);
  }
  check(b) {
    this.snap();
    if ('checked' in b.dataset) delete b.dataset.checked; else b.dataset.checked = '';
    this.done();
  }
  keydown(e) {
    if (Menu.key(e)) return;
    const s = this.sel(), cmd = e.metaKey || e.ctrlKey;
    if (!s || e.isComposing) return;
    if (e.key === 'Tab' && !cmd) {
      e.preventDefault();
      if (s.blocks.some(b => LIST[b.dataset.type])) { this.snap(); this.indent(s.blocks, e.shiftKey ? -1 : 1); this.done(); }
    } else if (e.key === 'Enter' && cmd) {
      e.preventDefault();
      s.blocks.filter(b => b.dataset.type === 'todo').forEach(b => this.check(b));
    } else if (e.key === 'Enter' && e.shiftKey) {
      e.preventDefault(); // Zeilenumbruch im selben Block
      this.snap(); this.deleteSel(); this.lineBreak(); this.done();
    } else if (e.key === 'ArrowUp' && !cmd && !e.shiftKey && s.collapsed && s.sb === this.root.firstElementChild) {
      const c = s.range.getClientRects()[0];
      if (this.atStart(s) || this.isEmpty(s.sb) || (c && c.top < s.sb.getBoundingClientRect().top + 20)) { e.preventDefault(); this.leaveTop(); }
    } else if (!cmd && s.blocks.length > 1 && (e.key.length === 1 || e.key === 'Dead')) {
      this.snap(); this.deleteSel(); // über mehrere Blöcke getippt: erst sauber löschen
    }
  }
  beforeInput(e) {
    const t = e.inputType, s = this.sel();
    if (!s) return;
    if (t === 'historyUndo' || t === 'historyRedo') { e.preventDefault(); return; }
    if (t === 'insertParagraph') { e.preventDefault(); this.snap(); this.split(); this.done(); return; }
    if (t.startsWith('delete')) {
      if (s.blocks.length > 1) { e.preventDefault(); this.snap(); this.deleteSel(); this.done(); return; }
      if (t.endsWith('Backward') && this.atStart(s)) {
        e.preventDefault();
        const b = s.sb, prev = b.previousElementSibling;
        if (b.dataset.type !== 'text') { this.snap(); this.retype(b, 'text'); this.done(); }
        else if (prev) { this.snap(); this.merge(prev, b); this.done(); }
        else if (this.isEmpty(b) && b.nextElementSibling) { this.snap(); b.remove(); this.caret(this.root.firstElementChild, 0); this.done(); }
        else this.leaveTop();
        return;
      }
      if (t.endsWith('Forward') && this.atEnd(s)) {
        e.preventDefault();
        const next = s.sb.nextElementSibling;
        if (next) { this.snap(); this.merge(s.sb, next); this.done(); }
        return;
      }
      this.snap('delete');
    } else this.snap(t === 'insertText' || t === 'insertCompositionText' ? 'type' : undefined);
  }
  input(e) {
    if (e.isComposing) return;
    this.done();
    if (e.inputType === 'insertText' && /^[ \u00a0]$/.test(e.data || '')) this.autoformat();
    Menu.update(this);
  }
  // „- “, „[] “, „1. “, „> “ am Zeilenanfang
  autoformat() {
    const s = this.sel();
    if (!s?.collapsed) return;
    const { startContainer: n, startOffset: o } = s.range, was = s.sb.dataset.type;
    const m = noZW(this.textTo(s.sb, n, o)).match(/^(?:(\[ ?\])|(\[[xX]\])|([-*•])|(\d+)[.)]|(>))[ \u00a0]$/);
    if (!m) return;
    const type = m[1] || m[2] ? 'todo' : m[3] ? 'bullet' : m[4] ? 'number' : 'callout';
    if (was !== 'text' && !(was === 'bullet' && type === 'todo')) return;
    if (type === 'number') {
      const prev = s.sb.previousElementSibling;
      if (+m[4] !== 1 && !(prev?.dataset.type === 'number' && +m[4] === +prev.dataset.n + 1)) return;
    }
    this.snap();
    this.cutBefore(s, Infinity);
    this.retype(s.sb, type);
    if (m[2]) s.sb.dataset.checked = '';
    this.done();
  }
  // die letzten `len` Zeichen vor dem Cursor im Block entfernen
  cutBefore(s, len) {
    const b = s.sb, i = [...this.root.children].indexOf(b);
    const end = this.textTo(b, s.range.startContainer, s.range.startOffset).length, start = Math.max(0, end - len);
    this.restore([[i, start], [i, end]]);
    getSelection().getRangeAt(0).deleteContents();
    this.clean(b);
    this.restore([[i, start], [i, start]]);
  }

  // -- Zwischenablage --
  copy(e) {
    const s = this.sel();
    if (!s || s.collapsed) return false;
    e.preventDefault();
    const box = document.createElement('div'), lines = [];
    for (const b of s.blocks) {
      const r = document.createRange();
      r.selectNodeContents(b);
      if (b === s.sb) r.setStart(s.range.startContainer, s.range.startOffset);
      if (b === s.eb) r.setEnd(s.range.endContainer, s.range.endOffset);
      const part = document.createElement('div');
      part.append(r.cloneContents());
      const inner = inlineFrom(part.innerHTML);
      part.replaceChildren(inner);
      part.querySelectorAll('br').forEach(x => x.after('\n'));
      const text = part.textContent.replace(/\n$/, '');
      if (s.blocks.length === 1) { box.append(...part.childNodes); lines.push(text); break; }
      const { type } = b.dataset, indent = +b.dataset.indent || 0, checked = 'checked' in b.dataset;
      const line = document.createElement(type === 'bullet' || type === 'number' ? 'li' : 'p');
      Object.assign(line.dataset, { z: type, i: indent, c: checked ? 1 : 0 });
      if (type === 'todo') { const k = document.createElement('span'); k.dataset.skip = ''; k.textContent = checked ? '☑ ' : '☐ '; line.append(k); }
      line.append(...part.childNodes);
      if (line.tagName === 'LI') {
        const l = document.createElement(type === 'number' ? 'ol' : 'ul');
        if (type === 'number') l.start = b.dataset.n;
        l.append(line); box.append(l);
      } else box.append(line);
      lines.push('  '.repeat(indent) + { text: '', todo: checked ? '- [x] ' : '- [ ] ', bullet: '- ', number: b.dataset.n + '. ', callout: '> ' }[type] + text);
    }
    e.clipboardData.setData('text/plain', lines.join('\n'));
    e.clipboardData.setData('text/html', box.innerHTML);
    return true;
  }
  paste(e) {
    e.preventDefault();
    const html = e.clipboardData.getData('text/html'), text = e.clipboardData.getData('text/plain');
    let list = html ? importHTML(html) : [];
    if (!list.length && text) list = importText(text);
    if (!list.length || !this.sel()) return;
    this.snap();
    this.deleteSel();
    const s = this.sel();
    let b = s.sb;
    const r = document.createRange();
    r.selectNodeContents(b); r.setStart(s.range.startContainer, s.range.startOffset);
    const rest = r.extractContents(), tail = noZW(rest.textContent) ? rest : null;
    const [first, ...more] = list;
    if (this.isEmpty(b)) {
      b.replaceChildren();
      if (b.dataset.type === 'text' && first.type !== 'text') {
        this.retype(b, first.type);
        if (first.checked) b.dataset.checked = '';
        if (first.indent && LIST[first.type]) b.dataset.indent = Math.min(4, first.indent);
      }
    }
    b.append(first.content);
    for (const x of more) { const nb = makeBlock(x.type, x); b.after(nb); this.clean(b); b = nb; }
    if (tail && this.isEmpty(b)) b.replaceChildren();
    const i = [...this.root.children].indexOf(b), at = this.textTo(b, b, b.childNodes.length).length;
    if (tail) b.append(tail);
    this.clean(b);
    this.restore([[i, at], [i, at]]);
    this.done();
    b.scrollIntoView({ block: 'nearest' });
  }
}

// ---- „/“-Menü ----
const Menu = {
  el: document.getElementById('menu'), ed: null, hits: [], at: 0, len: 0,

  update(ed) {
    const s = ed.sel(), n = s?.range.startContainer;
    const m = s?.collapsed && n.nodeType === 3 && n.data.slice(0, s.range.startOffset).match(/(?:^|[\s\u200b])(\/([\p{L}-]*))$/u);
    if (!m) return this.hide();
    const q = m[2].toLowerCase();
    this.hits = TYPES.filter(t => t.find.split(' ').some(w => w.startsWith(q)) || t.name.toLowerCase().startsWith(q));
    if (!this.hits.length) return this.hide();
    this.ed = ed; this.len = m[1].length; this.at = 0;
    const r = document.createRange();
    r.setStart(n, s.range.startOffset - this.len); r.setEnd(n, s.range.startOffset);
    const c = r.getBoundingClientRect();
    this.el.hidden = false;
    this.draw();
    const h = this.el.offsetHeight;
    this.el.style.left = Math.min(c.left, innerWidth - 220) + 'px';
    this.el.style.top = (c.bottom + h + 8 > innerHeight ? Math.max(4, c.top - h - 4) : c.bottom + 4) + 'px';
  },
  draw() {
    this.el.replaceChildren(...this.hits.map((t, i) => {
      const d = document.createElement('div'), k = document.createElement('kbd');
      d.setAttribute('role', 'option');
      d.setAttribute('aria-selected', i === this.at);
      k.textContent = t.hint;
      d.append(t.name, k);
      d.onmousedown = e => { e.preventDefault(); this.at = i; this.pick(); };
      d.onmousemove = () => { if (this.at !== i) { this.at = i; this.draw(); } };
      return d;
    }));
  },
  key(e) {
    if (this.el.hidden) return false;
    const step = { ArrowDown: 1, ArrowUp: -1 }[e.key];
    if (step) { this.at = (this.at + step + this.hits.length) % this.hits.length; this.draw(); }
    else if (e.key === 'Enter' || e.key === 'Tab') this.pick();
    else if (e.key === 'Escape') this.hide();
    else { if (/^(Arrow|Home|End|Page)/.test(e.key)) this.hide(); return false; }
    e.preventDefault();
    return true;
  },
  pick() {
    const { ed, len } = this, t = this.hits[this.at];
    this.hide();
    const s = ed.sel();
    if (!s) return;
    ed.snap();
    ed.cutBefore(s, len);
    ed.retype(s.sb, t.type);
    ed.done();
  },
  hide() { this.el.hidden = true; },
};
