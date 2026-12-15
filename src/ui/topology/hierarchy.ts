// Group hierarchy of the overlay graph and its layout.
//
// Groups are prefix classes of the XOR identifier space, four bits (16 subgroups) per level, which is
// the Kademlia prefix tree with chains of single children removed: a group always splits into at
// least two subgroups. Far away a group is drawn as one node and the links between two groups as one
// edge; zooming in splits a group into its subgroups, down to single identities.
//
// Layout is computed once per scenario from the initial identifiers and the overlay links among them,
// top-down: the subgroups of a group are placed inside its disc by a small deterministic force
// simulation (no random numbers, fixed iteration count): repulsion between all subgroups, attraction
// along the links between them in proportion to their number, collision and containment. Identities that appear
// later (Sybils re-entering under new identifiers) are attached to the deepest group that matches their
// prefix, at a position derived from the identifier, so the picture stays stable and reproducible.

import type { Overlay } from './overlay.ts';

export const BITS = 4;
const FILL = 0.24; // share of the parent disc area given to its subgroups

export interface Group {
  prefix: number; // identifier bits above `bits`, rest zero
  bits: number; // prefix length
  digit: number; // the 4-bit digit that distinguishes it among its siblings
  depth: number;
  parent: number; // -1 for the root
  children: number[];
  x: number;
  y: number;
  r: number;
  init: number; // initial identities in the group
  initMember: number; // node index if the group is a single initial identity, else -1
  initId: number;
}

const maskOf = (bits: number): number => (bits <= 0 ? 0 : bits >= 32 ? 0xffffffff : (~0 << (32 - bits)) >>> 0);
const digitAt = (id: number, bits: number): number => (id >>> (32 - BITS - bits)) & 0xf;

const hash = (x: number): number => {
  let h = Math.imul(x ^ 0x5bd1e995, 0x27d4eb2d);
  h = Math.imul(h ^ (h >>> 15), 0x85ebca6b);
  return (h ^ (h >>> 13)) >>> 0;
};

export class Hierarchy {
  readonly groups: Group[] = [];

  /** Build from the initial identifiers (node index -> id) and the overlay links among them. */
  constructor(ids: number[], overlay: Overlay) {
    const all = ids.map((_, i) => i);
    const path: number[][] = ids.map(() => []);
    const build = (members: number[], bits: number, digit: number, parent: number, depth: number): number => {
      // compress: advance while all members share the next digit
      let b = bits;
      if (members.length > 1) {
        while (b + BITS <= 32) {
          const d0 = digitAt(ids[members[0]], b);
          if (members.every((m) => digitAt(ids[m], b) === d0)) b += BITS;
          else break;
        }
      } else b = Math.min(32, bits);
      const gi = this.groups.length;
      const single = members.length === 1;
      this.groups.push({
        prefix: (ids[members[0]] & maskOf(single ? bits : b)) >>> 0,
        bits: single ? bits : b,
        digit,
        depth,
        parent,
        children: [],
        x: 0,
        y: 0,
        r: 1,
        init: members.length,
        initMember: single ? members[0] : -1,
        initId: single ? ids[members[0]] >>> 0 : 0,
      });
      for (const m of members) path[m].push(gi);
      if (!single && b < 32) {
        const parts = new Map<number, number[]>();
        for (const m of members) {
          const d = digitAt(ids[m], b);
          const p = parts.get(d);
          if (p) p.push(m);
          else parts.set(d, [m]);
        }
        for (const d of [...parts.keys()].sort((x, y) => x - y)) {
          const ci = build(parts.get(d)!, b + BITS, d, gi, depth + 1);
          this.groups[gi].children.push(ci);
        }
      }
      return gi;
    };
    build(all, 0, 0, -1, 0);
    this.layout(path, overlay);
  }

  private layout(path: number[][], ov: Overlay): void {
    const G = this.groups;
    G[0].x = 0;
    G[0].y = 0;
    G[0].r = 1;
    // breadth-first, so every group's siblings and ancestors are placed before its children
    const order: number[] = [0];
    for (let q = 0; q < order.length; q++) order.push(...G[order[q]].children);
    const ancestorAt = (node: number, depth: number): number => {
      const p = path[node];
      return p[Math.min(depth, p.length - 1)];
    };
    // links between two subgroups of a group, collected once per group as flat pairs (child u, child v)
    const inner: number[][] = G.map(() => []);
    for (let e = 0; e < ov.count; e++) {
      const u = ov.from[e];
      const v = ov.to[e];
      if (u >= path.length || v >= path.length) continue;
      const pu = path[u];
      for (let d = 0; d < pu.length - 1; d++) {
        const gi = pu[d];
        const cu = pu[d + 1];
        const gv = ancestorAt(v, d);
        if (gv === gi) {
          const cv = ancestorAt(v, d + 1);
          if (cv !== cu && G[cv].parent === gi) inner[gi].push(cu, cv);
        }
      }
    }
    for (const gi of order) {
      const g = G[gi];
      const kids = g.children;
      if (!kids.length) continue;
      const m = kids.length;
      const R = g.r;
      const r = kids.map((c) => R * Math.sqrt((FILL * G[c].init) / g.init));
      const px = new Float64Array(m);
      const py = new Float64Array(m);
      for (let i = 0; i < m; i++) {
        const a = (2 * Math.PI * G[kids[i]].digit) / 16 - Math.PI / 2;
        px[i] = g.x + 0.55 * R * Math.cos(a);
        py[i] = g.y + 0.55 * R * Math.sin(a);
      }
      // link weights between siblings
      const idx = new Map<number, number>(kids.map((c, i) => [c, i]));
      const w = new Float64Array(m * m);
      const inn = inner[gi];
      for (let k = 0; k < inn.length; k += 2) {
        const cu = idx.get(inn[k])!;
        const cv = idx.get(inn[k + 1])!;
        w[cu * m + cv]++;
        w[cv * m + cu]++;
      }
      let wMax = 0;
      for (let i = 0; i < m * m; i++) wMax = Math.max(wMax, w[i]);
      // Fruchterman-Reingold inside the parent disc: every pair repels, linked pairs attract in
      // proportion to their share of links, so strongly linked (XOR-near) subgroups end up side by
      // side and the rest spread over the disc, leaving room for the edges between them.
      const pad = 0.05 * R;
      const kfr = 1.25 * Math.sqrt((Math.PI * (0.8 * R) ** 2) / m);
      const fx = new Float64Array(m);
      const fy = new Float64Array(m);
      const ITER = 300;
      for (let it = 0; it < ITER; it++) {
        const temp = R * (0.1 * (1 - it / ITER) + 0.002);
        fx.fill(0);
        fy.fill(0);
        for (let i = 0; i < m; i++) {
          for (let j = i + 1; j < m; j++) {
            let dx = px[i] - px[j];
            let dy = py[i] - py[j];
            let d = Math.hypot(dx, dy);
            if (d < 1e-9 * R) {
              dx = 1e-6 * R * (j - i);
              dy = 1e-6 * R;
              d = Math.hypot(dx, dy);
            }
            let f = (kfr * kfr) / d;
            if (wMax > 0 && w[i * m + j] > 0) f -= ((w[i * m + j] / wMax) * d * d) / kfr;
            fx[i] += (dx / d) * f;
            fy[i] += (dy / d) * f;
            fx[j] -= (dx / d) * f;
            fy[j] -= (dy / d) * f;
          }
        }
        for (let i = 0; i < m; i++) {
          const len = Math.hypot(fx[i], fy[i]);
          if (len > 0) {
            const step = Math.min(len, temp);
            px[i] += (fx[i] / len) * step;
            py[i] += (fy[i] / len) * step;
          }
        }
        // collisions and containment
        for (let pass = 0; pass < 2; pass++) {
          for (let i = 0; i < m; i++) {
            for (let j = i + 1; j < m; j++) {
              const dx = px[j] - px[i];
              const dy = py[j] - py[i];
              const d = Math.hypot(dx, dy) || 1e-9;
              const touch = r[i] + r[j] + pad;
              if (d < touch) {
                const push = (touch - d) / 2;
                px[i] -= (dx / d) * push;
                py[i] -= (dy / d) * push;
                px[j] += (dx / d) * push;
                py[j] += (dy / d) * push;
              }
            }
          }
          for (let i = 0; i < m; i++) {
            const dx = px[i] - g.x;
            const dy = py[i] - g.y;
            const d = Math.hypot(dx, dy);
            const lim = 0.95 * R - r[i];
            if (d > lim && d > 0) {
              px[i] = g.x + (dx / d) * Math.max(0, lim);
              py[i] = g.y + (dy / d) * Math.max(0, lim);
            }
          }
        }
      }
      for (let i = 0; i < m; i++) {
        const c = G[kids[i]];
        c.x = px[i];
        c.y = py[i];
        c.r = r[i];
      }
    }
  }

  /** Deepest group whose prefix matches the identifier. */
  locate(id: number): number {
    let g = 0;
    for (;;) {
      const kids = this.groups[g].children;
      let next = -1;
      for (const c of kids) {
        const k = this.groups[c];
        // a single-identity group matches on the digit that distinguished it
        const bits = k.initMember >= 0 ? this.groups[g].bits + BITS : k.bits;
        if (((id & maskOf(bits)) >>> 0) === ((k.initMember >= 0 ? k.initId & maskOf(bits) : k.prefix) >>> 0)) {
          next = c;
          break;
        }
      }
      if (next < 0) return g;
      g = next;
    }
  }

  /** Position of an identity located in group g. */
  position(id: number, g: number): [number, number] {
    const G = this.groups[g];
    if (G.initMember >= 0 && G.initId === id >>> 0) return [G.x, G.y];
    const h1 = hash(id);
    const h2 = hash(id ^ 0xa5a5a5a5);
    const a = (h1 / 4294967296) * 2 * Math.PI;
    const rr = G.r * (G.children.length ? 0.85 : 0.6) * (0.4 + 0.6 * (h2 / 4294967296));
    return [G.x + rr * Math.cos(a), G.y + rr * Math.sin(a)];
  }

  /** Path of group indices from the root to g. */
  pathTo(g: number): number[] {
    const p: number[] = [];
    for (let x = g; x >= 0; x = this.groups[x].parent) p.push(x);
    return p.reverse();
  }

  /** Prefix as groups of four bits, e.g. "1011·0010". */
  label(g: number): string {
    const G = this.groups[g];
    const bits = G.initMember >= 0 ? (G.parent >= 0 ? this.groups[G.parent].bits + BITS : 0) : G.bits;
    const id = G.initMember >= 0 ? G.initId : G.prefix;
    const parts: string[] = [];
    for (let b = 0; b < bits; b += BITS) parts.push(((id >>> (32 - BITS - b)) & 0xf).toString(2).padStart(4, '0'));
    return parts.join('·');
  }

  /** Prefix as hexadecimal digits (one digit per four bits), e.g. "b2". Empty for the root. */
  hex(g: number): string {
    const bits = this.prefixBits(g);
    const G = this.groups[g];
    const id = G.initMember >= 0 ? G.initId : G.prefix;
    return (id >>> 0).toString(16).padStart(8, '0').slice(0, bits / BITS);
  }

  /** Lowest common ancestor of two groups. */
  lca(a: number, b: number): number {
    const pa = this.pathTo(a);
    const pb = this.pathTo(b);
    let i = 0;
    while (i < pa.length && i < pb.length && pa[i] === pb[i]) i++;
    return pa[Math.max(0, i - 1)];
  }

  prefixBits(g: number): number {
    const G = this.groups[g];
    return G.initMember >= 0 ? (G.parent >= 0 ? this.groups[G.parent].bits + BITS : 0) : G.bits;
  }
}
