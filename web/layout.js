'use strict';
// Anordnung der Felder als Baum. Blatt: {pane}, Teilung: {dir:'row'|'col', kids, sizes}. sizes ergeben zusammen 1.
const Layout = {
  tree: null,

  leaves(n = this.tree) { return !n ? [] : n.pane ? [n.pane] : n.kids.flatMap(k => this.leaves(k)); },

  parent(id, n = this.tree) {
    if (!n || n.pane) return null;
    for (const [i, k] of n.kids.entries()) {
      if (k.pane === id) return { node: n, i };
      const hit = this.parent(id, k);
      if (hit) return hit;
    }
    return null;
  },

  // Neues Blatt neben `target` (ein Feld) oder, ohne target, an den Rand der ganzen Fläche.
  insert(leaf, side, target) {
    const dir = side === 'left' || side === 'right' ? 'row' : 'col';
    const first = side === 'left' || side === 'top';
    if (!this.tree) { this.tree = leaf; return; }
    if (!target) {
      const t = this.tree;
      if (t.dir === dir) {
        const f = 1 / (t.kids.length + 1);
        t.sizes = t.sizes.map(s => s * (1 - f));
        t.kids.splice(first ? 0 : t.kids.length, 0, leaf);
        t.sizes.splice(first ? 0 : t.sizes.length, 0, f);
      } else this.tree = { dir, kids: first ? [leaf, t] : [t, leaf], sizes: [.5, .5] };
      return;
    }
    const p = this.parent(target);
    if (p && p.node.dir === dir) {
      const half = p.node.sizes[p.i] / 2;
      p.node.sizes[p.i] = half;
      p.node.kids.splice(first ? p.i : p.i + 1, 0, leaf);
      p.node.sizes.splice(p.i, 0, half);
    } else {
      const old = { pane: target };
      const n = { dir, kids: first ? [leaf, old] : [old, leaf], sizes: [.5, .5] };
      if (p) p.node.kids[p.i] = n; else this.tree = n;
    }
  },

  remove(id) {
    const p = this.parent(id);
    if (!p) { this.tree = null; return; }
    const { node, i } = p;
    node.kids.splice(i, 1);
    node.sizes.splice(i, 1);
    const sum = node.sizes.reduce((a, b) => a + b, 0);
    node.sizes = node.sizes.map(s => s / sum);
    this.tree = this.tidy(this.tree);
  },

  // Teilungen mit nur einem Kind auflösen, gleich gerichtete zusammenlegen.
  tidy(n) {
    if (n.pane) return n;
    const kids = [], sizes = [];
    n.kids.forEach((k, i) => {
      k = this.tidy(k);
      if (k.dir === n.dir) k.kids.forEach((g, j) => { kids.push(g); sizes.push(n.sizes[i] * k.sizes[j]); });
      else { kids.push(k); sizes.push(n.sizes[i]); }
    });
    return kids.length === 1 ? kids[0] : { dir: n.dir, kids, sizes };
  },

  swap(a, b) {
    const set = (n, f) => { if (n.pane) n.pane = f(n.pane); else n.kids.forEach(k => set(k, f)); };
    set(this.tree, id => id === a ? b : id === b ? a : id);
  },

  // Rechtecke in Prozent: onPane(id, rect), onDivider(node, i, rect)
  measure(onPane, onDivider, n = this.tree, r = { x: 0, y: 0, w: 100, h: 100 }) {
    if (!n) return;
    if (n.pane) { onPane(n.pane, r); return; }
    let at = 0;
    n.kids.forEach((k, i) => {
      const s = n.sizes[i];
      const c = n.dir === 'row'
        ? { x: r.x + r.w * at, y: r.y, w: r.w * s, h: r.h }
        : { x: r.x, y: r.y + r.h * at, w: r.w, h: r.h * s };
      this.measure(onPane, onDivider, k, c);
      if (i) onDivider(n, i, c, r);
      at += s;
    });
  },

  // Kleinste sinnvolle Größe in Pixeln entlang einer Richtung
  min(n, dir) {
    if (n.pane) return dir === 'row' ? 160 : 100;
    const m = n.kids.map(k => this.min(k, dir));
    return n.dir === dir ? m.reduce((a, b) => a + b, 0) : Math.max(...m);
  },
};
