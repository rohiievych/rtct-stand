// Canvas renderer of the overlay as a graph of groups with semantic zoom.
//
// Far away every node of the picture is a group of identities (a prefix class of the Hierarchy, one
// hexadecimal digit per level) and every edge is the bundle of overlay links between two groups: its
// width grows with the number of links, its colour with the share of links that lead to Sybil
// identities. A group opens once its subgroups would be legible: it splits into its subgroups, and at
// the same moment each of its edges splits into branches, one per subgroup, that join the edge at a
// port on the group's border, so the edge itself stays one trunk between the two groups. Down to single
// identities and single links. Edge width is proportional to the number of links, so the branches of
// an edge add up to its trunk.
// Geometry is kept in double precision and drawn in screen space, so deep zoom stays exact.

import { select, type Selection } from 'd3-selection';
import { zoom as d3zoom, zoomIdentity, type ZoomBehavior, type ZoomTransform } from 'd3-zoom';
import 'd3-transition';
import { CAL } from '../../params.ts';
import { isShared, type Controller } from '../sim/controller.ts';
import { C, FONT } from '../theme.ts';
import type { Hierarchy } from './hierarchy.ts';
import { hex32 } from './ids.ts';
import { count, plural, W as WORDS } from '../words.ts';

// A group opens when its subgroups would be legible: when its typical subgroup would get a disc of
// at least CHILD_PX on screen, and never before the group itself is OPEN_MIN_PX large.
const CHILD_PX = 11;
const OPEN_MIN_PX = 45;
const FADE = 0.2; // opening cross-fade band, as a share of the opening radius
const MARGIN = 60;
const TAU = Math.PI * 2;
const FIT = 0.46; // share of the shorter side filled by a zoomed group (radius)
const STUB = 24; // length of a link stub towards an end outside the view

export interface GroupInfo {
  group: number;
  hex: string;
  bits: number;
  total: number;
  alive: number;
  sybil: number;
  ghosts: number;
  active: number;
  victim: boolean;
  subgroups: number;
  linksOut: number; // links with exactly one end in the group
  linksOutSybil: number; // of them, leading to a Sybil identity
  linksIn: number; // links inside the group
}

export type Hover =
  | { kind: 'node'; node: number; x: number; y: number }
  | { kind: 'group'; info: GroupInfo; x: number; y: number }
  | { kind: 'edge'; a: string; b: string; n: number; sybil: number; x: number; y: number }
  | null;

export interface Focus {
  path: number[]; // groups from the root to the one the view is centred on
  scale: number;
}

// Elements of the edge picture: drawn anchors (group index, or groups.length + node index) and ports
// (a point on an opened group's border facing the group or node the links lead to).
interface Edge {
  p: number; // end elements
  q: number;
  sa: number; // the two sides the links run between (a group or an anchor), for hover and highlight
  sb: number;
  ctx: number; // group the edge lives in, times 3 plus its kind (0 direct, 1 branch, 2 trunk):
  // its strength is judged against the other edges of the same kind there
  rel: number; // n relative to the strongest edge of the same group
  out: number; // for a branch: the port at its outer end, where it joins the edge that carries it on
  alpha: number;
  rgb: string;
  n: number;
  s: number; // links leading to a Sybil identity
  x0: number;
  y0: number;
  x1: number;
  y1: number;
  cx: number; // control point of a branch inside a group (NaN for a straight trunk)
  cy: number;
  w: number;
  stub: boolean;
}

export class TopologyRenderer {
  private ctx: CanvasRenderingContext2D;
  private W = 0;
  private H = 0;
  private dpr = 1;
  private t: ZoomTransform = zoomIdentity;
  private zoom: ZoomBehavior<HTMLCanvasElement, unknown>;
  private sel: Selection<HTMLCanvasElement, unknown, null, undefined>;
  private hier: Hierarchy | null = null;
  // per node
  private locG = new Int32Array(0);
  private idCache = new Uint32Array(0);
  private npx = new Float64Array(0);
  private npy = new Float64Array(0);
  private anchorOf = new Int32Array(0);
  private ax = new Float64Array(0); // screen position of the drawn anchor
  private ay = new Float64Array(0);
  private visible = new Uint8Array(0); // node drawn individually and on screen
  // per group
  private gsx = new Float64Array(0);
  private gsy = new Float64Array(0);
  private gsr = new Float64Array(0);
  private state = new Uint8Array(0); // 0 not reached, 1 collapsed on screen, 2 opened, 3 collapsed off screen
  private gT = new Float64Array(0); // opening progress 0..1
  private cnt = new Int32Array(0);
  private syb = new Int32Array(0);
  private ghost = new Int32Array(0);
  private act = new Int32Array(0);
  private hasVictim = new Uint8Array(0);
  private openAt = new Float64Array(0); // on-screen radius at which a group opens
  // frame lists
  private leaves: number[] = [];
  private discs: number[] = [];
  private opened: number[] = [];
  private edges: Edge[] = [];
  private idVersion = 0;
  private fitted = false;
  private hoverAnchor = -1;
  hover: Hover = null;
  onHover: (h: Hover) => void = () => {};
  onFocus: (f: Focus) => void = () => {};
  private lastFocusKey = '';

  private readonly canvas: HTMLCanvasElement;
  private readonly ctrl: Controller;

  constructor(canvas: HTMLCanvasElement, ctrl: Controller) {
    this.canvas = canvas;
    this.ctrl = ctrl;
    this.ctx = canvas.getContext('2d')!;
    this.sel = select(canvas);
    this.zoom = d3zoom<HTMLCanvasElement, unknown>()
      .scaleExtent([1, 1e9])
      .on('zoom', (e: { transform: ZoomTransform }) => {
        this.t = e.transform;
        if (this.hover) this.setHover(null);
      });
    this.sel.call(this.zoom).on('dblclick.zoom', null);
    canvas.addEventListener('mousemove', (e) => this.pick(e.offsetX, e.offsetY));
    canvas.addEventListener('mouseleave', () => this.setHover(null));
    canvas.addEventListener('click', (e) => this.click(e.offsetX, e.offsetY));
  }

  private get fitK(): number {
    return (Math.min(this.W, this.H) * FIT) / 1.04;
  }

  resize(): void {
    const r = this.canvas.getBoundingClientRect();
    const dpr = window.devicePixelRatio || 1;
    if (r.width === this.W && r.height === this.H && dpr === this.dpr) return;
    this.W = r.width;
    this.H = r.height;
    this.dpr = dpr;
    this.canvas.width = Math.round(r.width * dpr);
    this.canvas.height = Math.round(r.height * dpr);
    const fk = this.fitK;
    this.zoom.scaleExtent([fk * 0.6, fk * 1e7]).extent([
      [0, 0],
      [this.W, this.H],
    ]);
    if (!this.fitted && this.W > 0) {
      this.fitted = true;
      this.sel.call(this.zoom.transform, zoomIdentity.translate(this.W / 2, this.H / 2).scale(fk));
    }
  }

  /** Animate the camera so that a disc (layout units) fills the view. */
  zoomTo(cx: number, cy: number, r: number, ms = 900): void {
    const k = (Math.min(this.W, this.H) * FIT) / r;
    const target = zoomIdentity.translate(this.W / 2 - cx * k, this.H / 2 - cy * k).scale(k);
    this.sel.transition().duration(ms).call(this.zoom.transform, target);
  }

  zoomAll(): void {
    this.zoomTo(0, 0, 1.04);
  }

  /** Zoom by factor k around the centre of the view (buttons of the zoom control). */
  zoomBy(k: number, ms = 350): void {
    this.sel.transition().duration(ms).call(this.zoom.scaleBy, k, [this.W / 2, this.H / 2]);
  }

  zoomGroup(g: number, ms = 900): void {
    const H = this.ctrl.hierarchy;
    if (g <= 0) return this.zoomAll();
    const G = H.groups[g];
    this.zoomTo(G.x, G.y, G.r * 1.08, ms);
  }

  /**
   * Smallest group that holds the victim and its whole routing table, zoomed at least so far that
   * every group on the victim's path is open and the victim shows as a node of its own.
   */
  zoomVictim(): void {
    const net = this.ctrl.net;
    const H = this.ctrl.hierarchy;
    this.ensure();
    const vg = H.locate(net.nodes[net.victim].id >>> 0);
    const table = net.routingTable().map((i) => H.locate(net.nodes[i].id >>> 0));
    let g = vg;
    for (const t of table) g = H.lca(g, t);
    const G = H.groups[g];
    // scale at which every group on the path to a group is fully open
    const opens = (leaf: number): number => {
      let need = 0;
      for (const a of H.pathTo(leaf)) {
        const A = H.groups[a];
        if (A.children.length && a > 0) need = Math.max(need, (this.openAt[a] * (1 + FADE) * 1.05) / A.r);
      }
      return need;
    };
    let k = Math.max((Math.min(this.W, this.H) * FIT) / (G.r * 1.08), opens(vg));
    const kTable = Math.max(0, ...table.map(opens));
    if (kTable <= 3 * k) k = Math.max(k, kTable);
    let [cx, cy] = [G.x, G.y];
    const [vx, vy] = [this.npx[net.victim], this.npy[net.victim]];
    if (Math.abs(vx - cx) * k > this.W / 2 - 80 || Math.abs(vy - cy) * k > this.H / 2 - 80) [cx, cy] = [vx, vy];
    const target = zoomIdentity.translate(this.W / 2 - cx * k, this.H / 2 - cy * k).scale(k);
    this.sel.transition().duration(900).call(this.zoom.transform, target);
  }

  zoomNode(node: number): void {
    const H = this.ctrl.hierarchy;
    const g = H.locate(this.ctrl.net.nodes[node].id >>> 0);
    const G = H.groups[g];
    this.zoomGroup(G.children.length || G.parent < 0 ? g : G.parent);
  }

  private setHover(h: Hover): void {
    this.hover = h;
    this.hoverAnchor = h?.kind === 'group' ? h.info.group : h?.kind === 'node' ? this.anchorOf[h.node] : -1;
    this.onHover(h);
  }

  private pick(x: number, y: number): void {
    let best = -1;
    let bd = 12 * 12;
    for (const i of this.leaves) {
      const dx = this.ax[i] - x;
      const dy = this.ay[i] - y;
      const d = dx * dx + dy * dy;
      if (d < bd) {
        bd = d;
        best = i;
      }
    }
    if (best >= 0) {
      this.canvas.style.cursor = 'pointer';
      if (this.hover?.kind !== 'node' || this.hover.node !== best) this.setHover({ kind: 'node', node: best, x, y });
      else this.onHover((this.hover = { ...this.hover, x, y }));
      return;
    }
    // smallest disc under the pointer (collapsed groups, and groups still fading open)
    let g = -1;
    let gr = Infinity;
    const consider = (c: number) => {
      const dx = this.gsx[c] - x;
      const dy = this.gsy[c] - y;
      const r = this.gsr[c];
      if (dx * dx + dy * dy <= (r + 3) ** 2 && r < gr) {
        gr = r;
        g = c;
      }
    };
    for (const c of this.discs) consider(c);
    for (const c of this.opened) if (c > 0 && this.gT[c] < 0.5) consider(c);
    if (g >= 0) {
      this.canvas.style.cursor = 'zoom-in';
      if (this.hover?.kind !== 'group' || this.hover.info.group !== g) this.setHover({ kind: 'group', info: this.groupInfo(g), x, y });
      else this.onHover((this.hover = { ...this.hover, x, y }));
      return;
    }
    // edges: nearest segment within a few pixels
    let e: Edge | null = null;
    let ed = Infinity;
    for (const c of this.edges) {
      if (Number.isNaN(c.x0) || c.alpha < 0.01) continue;
      const d = segDist(x, y, c.x0, c.y0, c.x1, c.y1);
      if (d < Math.max(4, c.w / 2 + 2) && d < ed) {
        ed = d;
        e = c;
      }
    }
    if (e) {
      this.canvas.style.cursor = 'help';
      this.setHover({ kind: 'edge', a: this.anchorLabel(e.sa), b: this.anchorLabel(e.sb), n: e.n, sybil: e.s, x, y });
      return;
    }
    this.canvas.style.cursor = 'grab';
    if (this.hover) this.setHover(null);
  }

  private click(x: number, y: number): void {
    this.pick(x, y);
    const h = this.hover;
    if (h?.kind === 'node') this.ctrl.select(h.node);
    else if (h?.kind === 'group') this.zoomGroup(h.info.group, 750);
    else if (!h) this.ctrl.select(null);
  }

  private anchorLabel(a: number): string {
    const H = this.ctrl.hierarchy;
    if (a < H.groups.length) return a === 0 ? 'уся мережа' : `група ${H.hex(a)}`;
    return `вузол ${hex32(this.ctrl.net.nodes[a - H.groups.length].id)}`;
  }

  /** Composition and links of a group, for the hover card. */
  groupInfo(g: number): GroupInfo {
    const H = this.ctrl.hierarchy;
    const nodes = this.ctrl.net.nodes;
    const ov = this.ctrl.overlay;
    const inG = (node: number): boolean => {
      for (let a = this.locG[node]; a >= 0; a = H.groups[a].parent) if (a === g) return true;
      return false;
    };
    let linksOut = 0;
    let linksOutSybil = 0;
    let linksIn = 0;
    for (let e = 0; e < ov.count; e++) {
      const u = inG(ov.from[e]);
      const v = inG(ov.to[e]);
      if (u && v) linksIn++;
      else if (u || v) {
        linksOut++;
        if (nodes[ov.to[e]].sybil) linksOutSybil++;
      }
    }
    return {
      group: g,
      hex: H.hex(g),
      bits: H.prefixBits(g),
      total: this.cnt[g],
      alive: this.cnt[g] - this.ghost[g],
      sybil: this.syb[g],
      ghosts: this.ghost[g],
      active: this.act[g],
      victim: this.hasVictim[g] === 1,
      subgroups: H.groups[g].children.length,
      linksOut,
      linksOutSybil,
      linksIn,
    };
  }

  private ensure(): void {
    const H = this.ctrl.hierarchy;
    const nodes = this.ctrl.net.nodes;
    const n = nodes.length;
    if (H !== this.hier || this.locG.length !== n) {
      this.hier = H;
      this.locG = new Int32Array(n);
      this.idCache = new Uint32Array(n);
      this.npx = new Float64Array(n);
      this.npy = new Float64Array(n);
      this.anchorOf = new Int32Array(n);
      this.ax = new Float64Array(n);
      this.ay = new Float64Array(n);
      this.visible = new Uint8Array(n);
      for (let i = 0; i < n; i++) this.idCache[i] = ~nodes[i].id >>> 0; // force recompute
      const m = H.groups.length;
      this.gsx = new Float64Array(m);
      this.gsy = new Float64Array(m);
      this.gsr = new Float64Array(m);
      this.state = new Uint8Array(m);
      this.gT = new Float64Array(m);
      this.cnt = new Int32Array(m);
      this.syb = new Int32Array(m);
      this.ghost = new Int32Array(m);
      this.act = new Int32Array(m);
      this.hasVictim = new Uint8Array(m);
      this.openAt = new Float64Array(m);
      for (let g = 0; g < m; g++) {
        const kids = H.groups[g].children;
        if (!kids.length) continue;
        const frac = kids.map((c) => H.groups[c].r / H.groups[g].r).sort((p, q) => p - q);
        this.openAt[g] = Math.max(OPEN_MIN_PX, CHILD_PX / frac[Math.floor(frac.length / 2)]);
      }
    }
    for (let i = 0; i < n; i++) {
      const id = nodes[i].id >>> 0;
      if (this.idCache[i] !== id) {
        const g = H.locate(id);
        const [x, y] = H.position(id, g);
        this.locG[i] = g;
        this.npx[i] = x;
        this.npy[i] = y;
        this.idCache[i] = id;
        this.idVersion++;
      }
    }
  }

  /** Subtree composition of every group, from the live model state. */
  private count(): void {
    const H = this.ctrl.hierarchy;
    const net = this.ctrl.net;
    const nodes = net.nodes;
    this.cnt.fill(0);
    this.syb.fill(0);
    this.ghost.fill(0);
    this.act.fill(0);
    this.hasVictim.fill(0);
    const open = this.ctrl.obs.open;
    for (let i = 0; i < nodes.length; i++) {
      const nd = nodes[i];
      const a = open.get(i)?.length ?? 0;
      for (let g = this.locG[i]; g >= 0; g = H.groups[g].parent) {
        this.cnt[g]++;
        if (!nd.alive) this.ghost[g]++;
        else if (nd.sybil) this.syb[g]++;
        this.act[g] += a;
        if (i === net.victim) this.hasVictim[g] = 1;
      }
    }
  }

  private traverse(): void {
    const H = this.ctrl.hierarchy;
    const G = H.groups;
    const { k, x: tx, y: ty } = this.t;
    const W = this.W;
    const Hh = this.H;
    this.state.fill(0);
    this.discs = [];
    this.opened = [];
    const visit = (g: number): void => {
      if (this.cnt[g] === 0) return;
      const grp = G[g];
      const sx = tx + grp.x * k;
      const sy = ty + grp.y * k;
      const sr = grp.r * k;
      this.gsx[g] = sx;
      this.gsy[g] = sy;
      this.gsr[g] = sr;
      const onScreen = g === 0 || !(sx + sr < -MARGIN || sx - sr > W + MARGIN || sy + sr < -MARGIN || sy - sr > Hh + MARGIN);
      if (!onScreen) {
        this.state[g] = 3;
        return;
      }
      if (grp.children.length && (g === 0 || sr > this.openAt[g])) {
        this.state[g] = 2;
        this.gT[g] = g === 0 ? 1 : Math.min(1, (sr - this.openAt[g]) / (FADE * this.openAt[g]));
        this.opened.push(g);
        for (const c of grp.children) visit(c);
        return;
      }
      this.state[g] = 1;
      if (this.cnt[g] > 1) this.discs.push(g);
    };
    visit(0);

    // anchor of every node: the topmost group on its path that is not opened, or the node itself
    const nodes = this.ctrl.net.nodes;
    const nG = G.length;
    this.leaves = [];
    for (let i = 0; i < nodes.length; i++) {
      let anchor = -1;
      for (let g = this.locG[i]; g >= 0; g = G[g].parent) if (this.state[g] !== 2) anchor = g;
      if (anchor >= 0 && !(this.state[anchor] === 1 && this.cnt[anchor] === 1)) {
        this.anchorOf[i] = anchor;
        this.ax[i] = this.gsx[anchor];
        this.ay[i] = this.gsy[anchor];
        this.visible[i] = 0;
        continue;
      }
      this.anchorOf[i] = nG + i;
      const x = tx + this.npx[i] * k;
      const y = ty + this.npy[i] * k;
      this.ax[i] = x;
      this.ay[i] = y;
      const on = x > -MARGIN && x < W + MARGIN && y > -MARGIN && y < Hh + MARGIN;
      this.visible[i] = on ? 1 : 0;
      if (on) this.leaves.push(i);
    }
  }

  private computeFocus(): void {
    const H = this.ctrl.hierarchy;
    const cx = this.W / 2;
    const cy = this.H / 2;
    const big = Math.min(this.W, this.H) * 0.3;
    const path = [0];
    for (;;) {
      const g = path[path.length - 1];
      if (this.state[g] !== 2) break;
      let next = -1;
      for (const c of H.groups[g].children) {
        if (this.state[c] === 0 || this.cnt[c] === 0) continue;
        const d = Math.hypot(this.gsx[c] - cx, this.gsy[c] - cy);
        if (d < this.gsr[c] && this.gsr[c] > big) {
          next = c;
          break;
        }
      }
      if (next < 0) break;
      path.push(next);
    }
    const scale = this.t.k / this.fitK;
    const key = `${path.join('.')}:${Math.round(Math.log10(scale) * 20)}`;
    if (key !== this.lastFocusKey) {
      this.lastFocusKey = key;
      this.onFocus({ path, scale });
    }
  }

  private lca(a: number, b: number): number {
    const G = this.hier!.groups;
    while (G[a].depth > G[b].depth) a = G[a].parent;
    while (G[b].depth > G[a].depth) b = G[b].parent;
    while (a !== b) {
      a = G[a].parent;
      b = G[b].parent;
    }
    return a;
  }

  /** Screen radius of an anchor (a group disc, or a node dot). */
  private anchorR(a: number): number {
    const nG = this.hier?.groups.length ?? 0;
    return a < nG ? Math.max(4, this.gsr[a]) : this.dotR(a - nG);
  }

  private dotR(i: number): number {
    if (i === this.ctrl.net.victim) return 7;
    const sr = this.gsr[this.locG[i]] || 0;
    return Math.max(3.5, Math.min(6, sr * 0.45));
  }

  private chainA = new Int32Array(64);
  private chainB = new Int32Array(64);
  private edgeKey = '';
  private edgeOv: unknown = null;
  private edgeAt = 0;

  /** Opened groups strictly between an anchor and the common group l, innermost first. */
  private containers(buf: Int32Array, anchor: number, g: number, l: number): number {
    const G = this.hier!.groups;
    let x = anchor < G.length ? G[anchor].parent : this.state[g] === 2 ? g : G[g].parent;
    let k = 0;
    while (x >= 0 && x !== l) {
      buf[k++] = x;
      x = G[x].parent;
    }
    return k;
  }

  /**
   * Aggregate the overlay links into the edges of the picture. A link between two sibling anchors is a
   * direct edge. Otherwise it leaves its anchor through the ports of every opened group around it
   * (innermost first), crosses between the two outermost such groups as a trunk, and enters the other
   * anchor the same way. Links sharing a piece of this route are merged into one edge, so a trunk
   * carries every link between two groups and splits into branches where the groups are open.
   */
  private collectEdges(): void {
    const ov = this.ctrl.overlay;
    const nodes = this.ctrl.net.nodes;
    const G = this.hier!.groups;
    const nG = G.length;
    const N = nG + nodes.length;
    const key = `${this.opened.join(',')}|${this.idVersion}`;
    const nowMs = performance.now();
    if (key !== this.edgeKey || (ov !== this.edgeOv && nowMs - this.edgeAt > 250)) {
      this.edgeAt = nowMs;
      this.edgeOv = ov;
      this.edgeKey = key;
      const M = N + N * nG + N;
      const port = (c: number, t: number) => N + c * N + t;
      const agg = new Map<number, Edge>();
      const add = (p: number, q: number, sa: number, sb: number, sy: number, ctx: number) => {
        const k = Math.min(p, q) * M + Math.max(p, q);
        const r = agg.get(k);
        if (r) {
          r.n++;
          r.s += sy;
        } else agg.set(k, { p, q, sa, sb, ctx, rel: 1, out: ctx % 3 === 1 ? q : -1, alpha: 0, rgb: '', n: 1, s: sy, x0: 0, y0: 0, x1: 0, y1: 0, cx: NaN, cy: NaN, w: 1, stub: false });
      };
      const A = this.chainA;
      const B = this.chainB;
      for (let e = 0; e < ov.count; e++) {
        const u = ov.from[e];
        const v = ov.to[e];
        const a = this.anchorOf[u];
        const b = this.anchorOf[v];
        if (a === b) continue;
        const sy = nodes[v].sybil ? 1 : 0;
        const ga = a < nG ? a : this.locG[u];
        const gb = b < nG ? b : this.locG[v];
        const l = ga === gb ? ga : this.lca(ga, gb);
        const ka = this.containers(A, a, ga, l);
        const kb = this.containers(B, b, gb, l);
        if (!ka && !kb) {
          add(a, b, a, b, sy, 3 * l);
          continue;
        }
        const topA = ka ? A[ka - 1] : a;
        const topB = kb ? B[kb - 1] : b;
        let pa = a;
        for (let j = 0; j < ka; j++) {
          const p = port(A[j], topB);
          add(pa, p, j ? A[j - 1] : a, topB, sy, 3 * A[j] + 1);
          pa = p;
        }
        let pb = b;
        for (let j = 0; j < kb; j++) {
          const p = port(B[j], topA);
          add(pb, p, j ? B[j - 1] : b, topA, sy, 3 * B[j] + 1);
          pb = p;
        }
        add(pa, pb, topA, topB, sy, 3 * l + 2);
      }
      const edges = [...agg.values()];
      const top = new Map<number, number>();
      for (const e of edges) top.set(e.ctx, Math.max(top.get(e.ctx) ?? 0, e.n));
      for (const e of edges) e.rel = e.n / top.get(e.ctx)!;
      // Edges between groups and between siblings: strong bundles of a group stand out, weak ones stay
      // as faint context. A branch takes the visibility of the edge it joins at its port, scaled by its
      // share there, so the branches of a strong edge read as its fan and those of a weak one stay faint.
      const carrier = new Map<number, Edge>(); // port -> the edge leaving it outwards
      const intoPort = new Map<number, number>(); // port -> largest branch arriving there
      for (const e of edges) {
        if (e.out >= 0) {
          const inner = e.p === e.out ? e.q : e.p;
          if (inner >= N) carrier.set(inner, e);
          intoPort.set(e.out, Math.max(intoPort.get(e.out) ?? 0, e.n));
        } else if (e.ctx % 3 === 2) {
          if (e.p >= N) carrier.set(e.p, e);
          if (e.q >= N) carrier.set(e.q, e);
        }
      }
      const alphaOf = (e: Edge, depth = 0): number => {
        if (e.alpha > 0) return e.alpha;
        if (e.out < 0 || depth > 64) return (e.alpha = 0.06 + 0.64 * e.rel ** 1.2);
        const c = carrier.get(e.out);
        const base = c ? alphaOf(c, depth + 1) : 0.06 + 0.64 * e.rel ** 1.2;
        // the fans of weak edges would only add clutter: they show on hover
        return (e.alpha = base < 0.12 ? 0.001 : base * (0.2 + 0.8 * (e.n / intoPort.get(e.out)!)));
      };
      for (const e of edges) {
        alphaOf(e);
        e.rgb = mixRgb([140, 150, 163], [235, 98, 99], e.s / e.n);
      }
      this.edges = edges.sort((x, y) => x.alpha - y.alpha || x.n - y.n);
    }

    // geometry of this frame
    const W = this.W;
    const Hh = this.H;
    const inView = (x: number, y: number) => x > -MARGIN && x < W + MARGIN && y > -MARGIN && y < Hh + MARGIN;
    // position, radius to clip at (0 for a port), inward normal for ports; written to scratch fields
    let px = 0;
    let py = 0;
    let pr = 0;
    let nx = 0;
    let ny = 0;
    const P = (el: number): void => {
      nx = ny = 0;
      if (el < nG) {
        px = this.gsx[el];
        py = this.gsy[el];
        pr = Math.max(4, this.gsr[el]);
        return;
      }
      if (el < N) {
        px = this.ax[el - nG];
        py = this.ay[el - nG];
        pr = this.dotR(el - nG);
        return;
      }
      const c = Math.floor((el - N) / N);
      const t = (el - N) % N;
      const tx = t < nG ? this.gsx[t] : this.ax[t - nG];
      const ty = t < nG ? this.gsy[t] : this.ay[t - nG];
      const dx = tx - this.gsx[c];
      const dy = ty - this.gsy[c];
      const d = Math.hypot(dx, dy) || 1;
      const r = this.gsr[c];
      px = this.gsx[c] + (dx / d) * r;
      py = this.gsy[c] + (dy / d) * r;
      pr = 0;
      nx = -(dx / d) * r;
      ny = -(dy / d) * r;
    };
    for (const r of this.edges) {
      P(r.p);
      const x0 = px, y0 = py, r0 = pr, n0x = nx, n0y = ny;
      P(r.q);
      const x1 = px, y1 = py, r1 = pr, n1x = nx, n1y = ny;
      const d = Math.hypot(x1 - x0, y1 - y0);
      r.w = Math.min(14, 0.9 + 0.055 * r.n);
      r.stub = false;
      r.cx = NaN;
      if (d <= r0 + r1 + 1) {
        r.x0 = r.x1 = NaN;
        continue;
      }
      const ux = (x1 - x0) / d;
      const uy = (y1 - y0) / d;
      const vis0 = inView(x0, y0);
      const vis1 = inView(x1, y1);
      if (!vis0 && !vis1) {
        // both ends outside: keep it only if it crosses the view
        const mx = (x0 + x1) / 2;
        const my = (y0 + y1) / 2;
        if (!inView(mx, my)) {
          r.x0 = r.x1 = NaN;
          continue;
        }
      } else if (!vis0 || !vis1) {
        // one end far outside: a short stub from the visible end towards the other
        const far = Math.max(Math.abs(vis0 ? x1 : x0) - W, Math.abs(vis0 ? y1 : y0) - Hh, vis0 ? -x1 : -x0, vis0 ? -y1 : -y0);
        if (far > 2 * Math.max(W, Hh)) {
          const [sx, sy, sr, dx, dy] = vis0 ? [x0, y0, r0, ux, uy] : [x1, y1, r1, -ux, -uy];
          r.x0 = sx + dx * sr;
          r.y0 = sy + dy * sr;
          r.x1 = sx + dx * (sr + STUB);
          r.y1 = sy + dy * (sr + STUB);
          r.stub = true;
          continue;
        }
      }
      r.x0 = x0 + ux * r0;
      r.y0 = y0 + uy * r0;
      r.x1 = x1 - ux * r1;
      r.y1 = y1 - uy * r1;
      // a branch arrives at its port across the border, so the branches of one trunk read as a fan
      if (r.q >= N && r.p < N) {
        r.cx = r.x1 + n1x * 0.35;
        r.cy = r.y1 + n1y * 0.35;
      } else if (r.p >= N && r.q < N) {
        r.cx = r.x0 + n0x * 0.35;
        r.cy = r.y0 + n0y * 0.35;
      }
    }
  }

  draw(): void {
    this.resize();
    if (!this.W) return;
    const ctrl = this.ctrl;
    const net = ctrl.net;
    const nodes = net.nodes;
    const ctx = this.ctx;
    const H = ctrl.hierarchy;
    const nG = H.groups.length;
    const now = net.now;
    const realNow = performance.now();
    const window = ctrl.window;
    this.ensure();
    this.count();
    this.traverse();
    this.computeFocus();
    this.collectEdges();

    ctx.setTransform(this.dpr, 0, 0, this.dpr, 0, 0);
    ctx.fillStyle = C.surface;
    ctx.fillRect(0, 0, this.W, this.H);

    // opened groups: a faint bubble that keeps the nesting readable, with its prefix
    for (const g of this.opened) {
      if (g === 0) continue;
      const sr = this.gsr[g];
      if (sr > 4 * Math.max(this.W, this.H)) continue;
      const a = this.gT[g];
      ctx.fillStyle = `rgba(255,255,255,${0.025 * a})`;
      ctx.strokeStyle = `rgba(156,156,156,${0.22 * a})`;
      ctx.lineWidth = 1;
      ctx.beginPath();
      ctx.arc(this.gsx[g], this.gsy[g], sr, 0, TAU);
      ctx.fill();
      ctx.stroke();
      if (sr > 120 && this.gsy[g] - sr > 70) {
        ctx.font = `12px ${FONT}`;
        ctx.textAlign = 'center';
        ctx.textBaseline = 'bottom';
        ctx.fillStyle = `rgba(190,190,190,${0.75 * a})`;
        const ly = this.gsy[g] - sr - 4;
        const alive = this.cnt[g] - this.ghost[g];
        const share = alive ? ` · Сивілли: ${Math.round((100 * this.syb[g]) / alive)} %` : '';
        ctx.fillText(`${count(alive, WORDS.node)}${share}`, this.gsx[g], ly);
      }
    }

    // edges: bundles of overlay links between drawn groups and nodes
    const focusA = this.hoverAnchor;
    const sel = ctrl.selected;
    const selA = sel !== null ? this.anchorOf[sel] : -1;
    const lit = focusA >= 0 ? focusA : selA;
    ctx.lineCap = 'round';
    for (const e of this.edges) {
      if (Number.isNaN(e.x0)) continue;
      let alpha = e.alpha;
      const on = lit >= 0 && (e.sa === lit || e.sb === lit);
      if (lit >= 0) alpha = on ? Math.min(0.95, Math.max(alpha, 0.1) * 1.8 + 0.25) : alpha * 0.3;
      if (alpha < 0.01) continue;
      const rgb = e.rgb;
      if (e.stub) {
        const gr = ctx.createLinearGradient(e.x0, e.y0, e.x1, e.y1);
        gr.addColorStop(0, `rgba(${rgb},${alpha * 0.7})`);
        gr.addColorStop(1, `rgba(${rgb},0)`);
        ctx.strokeStyle = gr;
      } else ctx.strokeStyle = `rgba(${rgb},${alpha})`;
      ctx.lineWidth = e.stub ? Math.min(e.w, 1.5) : e.w;
      ctx.beginPath();
      ctx.moveTo(e.x0, e.y0);
      if (Number.isNaN(e.cx)) ctx.lineTo(e.x1, e.y1);
      else ctx.quadraticCurveTo(e.cx, e.cy, e.x1, e.y1);
      ctx.stroke();
    }
    ctx.lineCap = 'butt';

    // routing table of the victim (the model's own table)
    const table = net.routingTable();
    const inTable = new Set(table);
    const vx = this.ax[net.victim];
    const vy = this.ay[net.victim];
    const vA = this.anchorOf[net.victim];
    const shared = isShared(net) ? net : null;
    for (const i of table) {
      if (this.anchorOf[i] === vA) continue;
      // shared check: an entry without the token of the latest resolved pulse is not used (dashed)
      const usable = !shared || shared.usable(i);
      ctx.strokeStyle = nodes[i].sybil ? `rgba(235,98,99,${usable ? 0.9 : 0.55})` : `rgba(106,171,241,${usable ? 0.9 : 0.55})`;
      ctx.lineWidth = 2;
      if (!usable) ctx.setLineDash([5, 4]);
      this.curve(vx, vy, this.ax[i], this.ay[i]);
      ctx.setLineDash([]);
    }

    // shared check: the committee that judged the selected identity's token at the latest pulse
    const com = shared && sel !== null ? shared.committeeOf(sel) : null;
    if (com && sel !== null) {
      ctx.lineWidth = 1.3;
      const seen = new Set<number>();
      for (const m of com.members) {
        if (seen.has(m) || this.anchorOf[m] === selA) continue;
        seen.add(m);
        ctx.strokeStyle = nodes[m].sybil ? 'rgba(235,98,99,0.8)' : 'rgba(239,239,239,0.7)';
        ctx.setLineDash([1.5, 3]);
        ctx.beginPath();
        ctx.moveTo(this.ax[sel], this.ay[sel]);
        ctx.lineTo(this.ax[m], this.ay[m]);
        ctx.stroke();
      }
      ctx.setLineDash([]);
    }

    // selected node: its contacts and the greedy lookup path towards the victim
    if (sel !== null && sel !== net.victim && nodes[sel]?.alive) {
      const ov = ctrl.overlay;
      ctx.strokeStyle = 'rgba(239,239,239,0.55)';
      ctx.lineWidth = 1.2;
      ctx.setLineDash([4, 4]);
      for (const j of ov.contacts[sel]) {
        if (this.anchorOf[j] === selA) continue;
        ctx.beginPath();
        ctx.moveTo(this.ax[sel], this.ay[sel]);
        ctx.lineTo(this.ax[j], this.ay[j]);
        ctx.stroke();
      }
      ctx.setLineDash([]);
      const path = ctrl.routeToVictim(sel);
      for (let h = 1; h < path.length; h++) {
        const p = path[h - 1];
        const q = path[h];
        if (this.anchorOf[p] === this.anchorOf[q]) continue;
        ctx.strokeStyle = nodes[q].sybil ? C.sybil : '#f5d76e';
        ctx.lineWidth = 3;
        this.arrow(this.ax[p], this.ay[p], this.ax[q], this.ay[q], this.anchorR(this.anchorOf[p]), this.anchorR(this.anchorOf[q]));
      }
      ctx.font = `600 11px ${FONT}`;
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      for (let h = 1; h < path.length; h++) {
        const q = path[h];
        if (this.anchorOf[q] < nG) continue;
        ctx.fillStyle = '#0b0b0b';
        ctx.beginPath();
        ctx.arc(this.ax[q] + 11, this.ay[q] - 11, 7, 0, TAU);
        ctx.fill();
        ctx.fillStyle = nodes[q].sybil ? C.sybil : '#f5d76e';
        ctx.fillText(String(h), this.ax[q] + 11, this.ay[q] - 10.5);
      }
    }

    // event checks issued by the victim's own lookups: verifier -> target
    ctx.setLineDash([3, 3]);
    ctx.strokeStyle = C.event;
    ctx.lineWidth = 1.4;
    for (const [node, list] of ctrl.obs.open) {
      if (!list.some((c) => c.byVictim) || this.anchorOf[node] === vA) continue;
      ctx.beginPath();
      ctx.moveTo(vx, vy);
      ctx.lineTo(this.ax[node], this.ay[node]);
      ctx.stroke();
    }
    ctx.setLineDash([]);

    // collapsed groups
    for (const g of this.discs) this.drawGroup(g, 1, focusA === g);

    // nodes
    const tRegen = net.cfg.tRegen;
    for (const i of this.leaves) {
      const n = nodes[i];
      const x = this.ax[i];
      const y = this.ay[i];
      const r = this.dotR(i);
      if (i === net.victim) {
        ctx.fillStyle = 'rgba(51,140,237,0.18)';
        ctx.beginPath();
        ctx.arc(x, y, 15, 0, TAU);
        ctx.fill();
      }
      if (!n.alive) {
        ctx.strokeStyle = 'rgba(235,98,99,0.75)';
        ctx.setLineDash([2, 2]);
        ctx.lineWidth = 1.2;
        ctx.beginPath();
        ctx.arc(x, y, r, 0, TAU);
        ctx.stroke();
        ctx.setLineDash([]);
        const t0 = ctrl.evictedAt.get(i);
        if (t0 !== undefined && tRegen > 0) {
          const left = Math.max(0, Math.min(1, 1 - (now - t0) / tRegen));
          ctx.strokeStyle = 'rgba(235,98,99,0.35)';
          ctx.lineWidth = 2;
          ctx.beginPath();
          ctx.arc(x, y, r + 3.5, -Math.PI / 2, -Math.PI / 2 + left * TAU);
          ctx.stroke();
        }
        continue;
      }
      ctx.fillStyle = i === net.victim ? C.victim : n.sybil ? C.sybil : C.honest;
      ctx.beginPath();
      ctx.arc(x, y, r, 0, TAU);
      ctx.fill();
      if (inTable.has(i) || i === sel) {
        ctx.strokeStyle = i === sel ? '#ffffff' : 'rgba(239,239,239,0.85)';
        ctx.lineWidth = i === sel ? 2 : 1.3;
        ctx.beginPath();
        ctx.arc(x, y, r + 2.5, 0, TAU);
        ctx.stroke();
      }
    }

    // groups that are still opening: their disc fades out over the subgroups
    for (const g of this.opened) if (g > 0 && this.gT[g] < 0.97) this.drawGroup(g, (1 - this.gT[g]) ** 2, focusA === g);

    // checks in flight: the verifier's local countdown of the window
    for (const [node, list] of ctrl.obs.open) {
      if (!this.visible[node] || !nodes[node].alive) continue;
      const x = this.ax[node];
      const y = this.ay[node];
      const r = this.dotR(node);
      list.forEach((c, j) => {
        const left = Math.max(0, Math.min(1, 1 - (now - c.t0) / window));
        ctx.strokeStyle = c.isEvent ? C.event : C.resident;
        ctx.lineWidth = 2.2;
        ctx.beginPath();
        ctx.arc(x, y, r + 3 + j * 3.5, -Math.PI / 2, -Math.PI / 2 + left * TAU);
        ctx.stroke();
      });
    }

    // consecutive misses towards j*
    const jStar = CAL.jStar;
    const deep = this.leaves.length < 400;
    if (deep) {
      for (const i of this.leaves) {
        if (!nodes[i].alive) continue;
        const s = ctrl.obs.streak(i);
        if (s <= 0) continue;
        const x = this.ax[i];
        const y = this.ay[i] + this.dotR(i) + 7;
        for (let j = 0; j < jStar; j++) {
          ctx.beginPath();
          ctx.arc(x + (j - (jStar - 1) / 2) * 5, y, 1.8, 0, TAU);
          if (j < s) {
            ctx.fillStyle = C.miss;
            ctx.fill();
          } else {
            ctx.strokeStyle = 'rgba(241,138,89,0.6)';
            ctx.lineWidth = 0.8;
            ctx.stroke();
          }
        }
      }
    }

    // transient effects (durations in real time, positions from the model)
    ctx.textAlign = 'center';
    ctx.textBaseline = 'bottom';
    ctx.font = `11px ${FONT}`;
    for (const { fx, real } of ctrl.fx) {
      const age = realNow - real;
      if (age < 0) continue;
      const leaf = this.visible[fx.node] === 1;
      const x = this.ax[fx.node];
      const y = this.ay[fx.node];
      if (fx.k === 'lookup') {
        const life = 650;
        if (age > life || this.anchorOf[fx.node] === vA) continue;
        const a = age / life;
        ctx.fillStyle = fx.outcome === 'hijacked' ? C.sybil : fx.outcome === 'waiting' ? C.event : C.routeHonest;
        ctx.beginPath();
        ctx.arc(vx + (x - vx) * a, vy + (y - vy) * a, 3, 0, TAU);
        ctx.fill();
        continue;
      }
      if (fx.k === 'verdict') {
        const life = 750;
        if (age > life || !leaf) continue;
        const a = age / life;
        ctx.strokeStyle = fx.ok ? `rgba(10,172,35,${1 - a})` : `rgba(241,138,89,${1 - a})`;
        ctx.lineWidth = 2;
        ctx.beginPath();
        ctx.arc(x, y, 6 + 12 * a, 0, TAU);
        ctx.stroke();
        if (deep) {
          ctx.fillStyle = fx.ok ? `rgba(83,197,86,${1 - a * 0.6})` : `rgba(241,138,89,${1 - a * 0.6})`;
          const txt = fx.ok ? `✓ ${fmtS(fx.rt)} с` : `✗ пропуск ${fx.streak ? `${fx.streak}/${jStar}` : ''}`;
          ctx.fillText(txt, x, y - 12 - 10 * a);
        }
        continue;
      }
      if (fx.k === 'evict') {
        const life = 1400;
        if (age > life) continue;
        const a = age / life;
        const r0 = leaf ? 6 : Math.min(this.anchorR(this.anchorOf[fx.node]), 40);
        ctx.strokeStyle = `rgba(220,60,61,${1 - a})`;
        ctx.lineWidth = 3 * (1 - a) + 0.5;
        ctx.beginPath();
        ctx.arc(x, y, r0 + 34 * a, 0, TAU);
        ctx.stroke();
        if (leaf && deep) {
          ctx.fillStyle = `rgba(235,98,99,${1 - a})`;
          ctx.fillText(fx.sybil ? 'вилучено' : 'хибне вилучення', x, y - 14);
        }
        continue;
      }
      if (fx.k === 'join') {
        const life = 1000;
        if (age > life || !leaf) continue;
        const a = age / life;
        ctx.strokeStyle = `rgba(239,239,239,${0.8 * (1 - a)})`;
        ctx.lineWidth = 1.5;
        ctx.beginPath();
        ctx.arc(x, y, 16 - 10 * a, 0, TAU);
        ctx.stroke();
      }
    }

    // victim label
    if (this.visible[net.victim]) {
      ctx.fillStyle = C.ink;
      ctx.font = `600 12px ${FONT}`;
      ctx.textAlign = 'left';
      ctx.textBaseline = 'middle';
      ctx.fillText('жертва', vx + 12, vy);
    }
  }

  /** One group as a node of the graph: composition on the rim, live identities in the middle. */
  private drawGroup(g: number, alpha: number, hot: boolean): void {
    const ctx = this.ctx;
    const x = this.gsx[g];
    const y = this.gsy[g];
    const r = Math.max(4, this.gsr[g]);
    const total = this.cnt[g];
    const ghosts = this.ghost[g];
    const sybil = this.syb[g];
    const honest = total - sybil - ghosts;
    const alive = total - ghosts;
    ctx.globalAlpha = alpha;
    if (this.act[g] > 0) {
      ctx.fillStyle = `rgba(210,142,5,${Math.min(0.5, 0.1 + 0.06 * this.act[g])})`;
      ctx.beginPath();
      ctx.arc(x, y, r + 3 + Math.min(9, 1.5 * this.act[g]), 0, TAU);
      ctx.fill();
    }
    ctx.fillStyle = hot ? '#22262c' : C.surface2;
    ctx.beginPath();
    ctx.arc(x, y, r, 0, TAU);
    ctx.fill();
    const lw = Math.max(2, Math.min(5, r * 0.1));
    ctx.lineWidth = lw;
    let a0 = -Math.PI / 2;
    const seg = (n: number, color: string, dash: number[] = []) => {
      if (!n) return;
      const a1 = a0 + (n / total) * TAU;
      ctx.strokeStyle = color;
      ctx.setLineDash(dash);
      ctx.beginPath();
      ctx.arc(x, y, Math.max(1, r - lw / 2), a0, a1);
      ctx.stroke();
      a0 = a1;
    };
    seg(honest, C.honest);
    seg(sybil, C.sybil);
    seg(ghosts, 'rgba(235,98,99,0.45)', [3, 3]);
    ctx.setLineDash([]);
    if (this.hasVictim[g]) {
      ctx.strokeStyle = C.victim;
      ctx.lineWidth = 2;
      ctx.beginPath();
      ctx.arc(x, y, r + 4, 0, TAU);
      ctx.stroke();
    }
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    if (alpha < 0.5) {
      // fading out while the group opens: no text over its subgroups
    } else if (r >= 26) {
      // two lines: nodes in the network, share of Sybils; the longest wording that fits the disc
      // (the prefix is shown in the hover card and the breadcrumb, not on the disc)
      const fs = Math.round(Math.max(12, Math.min(19, r * 0.4)));
      const small = Math.max(10, Math.round(fs * 0.56));
      const inner = r - lw - 3;
      const room = (dy: number, h: number): number => 2 * Math.sqrt(Math.max(0, inner * inner - (Math.abs(dy) + h / 2) ** 2));
      const y1 = y - fs * 0.35;
      const dy2 = fs * 0.7;
      // count, with the noun in a smaller font when it fits
      const num = alive.toLocaleString('uk-UA');
      const noun = plural(alive, WORDS.node);
      ctx.font = `600 ${fs}px ${FONT}`;
      const wNum = ctx.measureText(num).width;
      ctx.font = `${small}px ${FONT}`;
      const wNoun = ctx.measureText(noun).width;
      const gap = small * 0.35;
      if (wNum + gap + wNoun <= room(fs * 0.35, fs)) {
        const x0 = x - (wNum + gap + wNoun) / 2;
        ctx.textAlign = 'left';
        ctx.fillStyle = C.ink;
        ctx.font = `600 ${fs}px ${FONT}`;
        ctx.fillText(num, x0, y1);
        ctx.fillStyle = C.ink2;
        ctx.font = `${small}px ${FONT}`;
        ctx.fillText(noun, x0 + wNum + gap, y1 + (fs - small) * 0.18);
        ctx.textAlign = 'center';
      } else {
        ctx.fillStyle = C.ink;
        ctx.font = `600 ${fs}px ${FONT}`;
        ctx.fillText(num, x, y1);
      }
      if (alive > 0) {
        const p = Math.round((100 * sybil) / alive);
        ctx.fillStyle = sybil ? '#f0a0a0' : C.ink2;
        this.fitText([[`${small}px ${FONT}`, `Сивілли: ${p} %`], [`${small}px ${FONT}`, `${p} %`]], x, y + dy2, room(dy2, small));
      }
    } else if (r >= 9) {
      ctx.fillStyle = C.ink;
      ctx.font = `600 ${r >= 14 ? 12 : 10}px ${FONT}`;
      ctx.fillText(String(alive), x, y + 0.5);
    }
    ctx.globalAlpha = 1;
  }

  /** Draws the first of the variants (font, text) whose width fits; nothing if none fits. */
  private fitText(variants: [string, string][], x: number, y: number, width: number): void {
    const ctx = this.ctx;
    for (const [font, text] of variants) {
      ctx.font = font;
      if (ctx.measureText(text).width <= width) {
        ctx.fillText(text, x, y);
        return;
      }
    }
  }

  private arrow(x0: number, y0: number, x1: number, y1: number, r0 = 6, r1 = 8): void {
    const ctx = this.ctx;
    const d = Math.hypot(x1 - x0, y1 - y0);
    if (d < r0 + r1 + 2) return;
    const ux = (x1 - x0) / d;
    const uy = (y1 - y0) / d;
    const tx = x1 - ux * (r1 + 2);
    const ty = y1 - uy * (r1 + 2);
    const ex = tx - ux * 7;
    const ey = ty - uy * 7;
    ctx.beginPath();
    ctx.moveTo(x0 + ux * (r0 + 1), y0 + uy * (r0 + 1));
    ctx.lineTo(ex, ey);
    ctx.stroke();
    ctx.fillStyle = ctx.strokeStyle;
    ctx.beginPath();
    ctx.moveTo(tx, ty);
    ctx.lineTo(ex - uy * 5, ey + ux * 5);
    ctx.lineTo(ex + uy * 5, ey - ux * 5);
    ctx.closePath();
    ctx.fill();
  }

  private curve(x0: number, y0: number, x1: number, y1: number): void {
    const mx = (x0 + x1) / 2;
    const my = (y0 + y1) / 2;
    const dx = x1 - x0;
    const dy = y1 - y0;
    const ctx = this.ctx;
    ctx.beginPath();
    ctx.moveTo(x0, y0);
    ctx.quadraticCurveTo(mx - dy * 0.18, my + dx * 0.18, x1, y1);
    ctx.stroke();
  }
}

const fmtS = (s: number): string => (Number.isFinite(s) ? s.toLocaleString('uk-UA', { maximumFractionDigits: 1, minimumFractionDigits: 1 }) : '—');

const mixRgb = (a: number[], b: number[], t: number): string => {
  const u = Math.max(0, Math.min(1, t));
  return `${Math.round(a[0] + (b[0] - a[0]) * u)},${Math.round(a[1] + (b[1] - a[1]) * u)},${Math.round(a[2] + (b[2] - a[2]) * u)}`;
};

const segDist = (px: number, py: number, x0: number, y0: number, x1: number, y1: number): number => {
  const dx = x1 - x0;
  const dy = y1 - y0;
  const L = dx * dx + dy * dy;
  const t = L ? Math.max(0, Math.min(1, ((px - x0) * dx + (py - y0) * dy) / L)) : 0;
  return Math.hypot(px - (x0 + t * dx), py - (y0 + t * dy));
};
