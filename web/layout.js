'use strict';
// Anordnung der Zettel eines Blocks als Baum.
// Blatt: {pane}, Teilung: {dir:'row'|'col', kids, sizes}. sizes ergeben zusammen 1.
// Alle Funktionen geben einen neuen Baum zurück, damit man Anordnungen gefahrlos ausprobieren kann.
const Layout = {
  leaves(n) { return !n ? [] : n.kids ? n.kids.flatMap(k => this.leaves(k)) : [n]; },
  ids(n) { return this.leaves(n).map(l => l.pane); },
  map(n, f) { return !n ? null : n.kids ? { dir: n.dir, sizes: [...n.sizes], kids: n.kids.map(k => this.map(k, f)) } : f(n); },
  shape(n) { return !n ? '' : n.kids ? n.dir + '(' + n.kids.map(k => this.shape(k)).join() + ')' : n.pane; },
  dirOf: side => side === 'left' || side === 'right' ? 'row' : 'col',

  // Neues Kind an Stelle i: alle machen gleichmäßig Platz.
  squeeze(node, i, leaf) {
    const f = 1 / (node.kids.length + 1);
    node.sizes = node.sizes.map(s => s * (1 - f));
    node.kids.splice(i, 0, leaf);
    node.sizes.splice(i, 0, f);
  },

  // Blatt neben `target` (ein Zettel) oder, ohne target, an den Rand des ganzen Blocks.
  add(tree, leaf, side, target) {
    if (!tree) return leaf;
    const t = this.map(tree, l => ({ ...l })), dir = this.dirOf(side), first = side === 'left' || side === 'top';
    const pair = old => ({ dir, kids: first ? [leaf, old] : [old, leaf], sizes: [.5, .5] });
    if (!target) {
      if (t.dir !== dir) return pair(t);
      this.squeeze(t, first ? 0 : t.kids.length, leaf);
      return t;
    }
    const walk = n => {
      if (!n.kids) return n.pane === target ? pair(n) : n;
      const i = n.kids.findIndex(k => k.pane === target);
      if (i >= 0 && n.dir === dir) this.squeeze(n, first ? i : i + 1, leaf);
      else n.kids = n.kids.map(walk);
      return n;
    };
    return walk(t);
  },

  // Entfernen; Teilungen mit einem Kind lösen sich auf, gleich gerichtete verschmelzen.
  drop(tree, test) {
    if (!tree) return null;
    if (!tree.kids) return test(tree) ? null : { ...tree };
    const kids = [], sizes = [];
    tree.kids.forEach((k, i) => {
      k = this.drop(k, test);
      if (!k) return;
      if (k.dir === tree.dir) k.kids.forEach((g, j) => { kids.push(g); sizes.push(tree.sizes[i] * k.sizes[j]); });
      else { kids.push(k); sizes.push(tree.sizes[i]); }
    });
    if (kids.length < 2) return kids[0] || null;
    const sum = sizes.reduce((a, b) => a + b, 0);
    return { dir: tree.dir, kids, sizes: sizes.map(s => s / sum) };
  },

  // Rechtecke in Pixeln: rects (Zettel-id -> {x,y,w,h}) und gaps (Fugen zwischen zwei Nachbarn)
  measure(tree, box, gap) {
    const rects = new Map(), gaps = [];
    const walk = (n, r) => {
      if (!n.kids) { rects.set(n.pane, r); return; }
      const row = n.dir === 'row', room = (row ? r.w : r.h) - gap * (n.kids.length - 1);
      let at = row ? r.x : r.y;
      n.kids.forEach((k, i) => {
        const s = room * n.sizes[i];
        if (i) gaps.push(row ? { node: n, i, room, x: at - gap, y: r.y, w: gap, h: r.h } : { node: n, i, room, x: r.x, y: at - gap, w: r.w, h: gap });
        walk(k, row ? { x: at, y: r.y, w: s, h: r.h } : { x: r.x, y: at, w: r.w, h: s });
        at += s + gap;
      });
    };
    if (tree) walk(tree, box);
    return { rects, gaps };
  },

  // Kleinste sinnvolle Größe in Pixeln entlang einer Richtung
  min(n, dir, gap) {
    if (!n.kids) return dir === 'row' ? 160 : 90;
    const m = n.kids.map(k => this.min(k, dir, gap));
    return n.dir === dir ? m.reduce((a, b) => a + b, 0) + gap * (m.length - 1) : Math.max(...m);
  },
};
