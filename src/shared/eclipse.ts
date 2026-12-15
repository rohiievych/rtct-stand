// Eclipse of V victims under three check scopes (specification 2.6). The network follows the
// derivative-attack model (src/network.ts): 32-bit identifiers, XOR metric, a victim's routing table is
// its B closest live nodes, s eclipse Sybils per victim get identifiers within 2^12 of the victim (closer
// than any honest node), victim lookups every 60 s on average, network uses of every identity every 600 s,
// a Sybil evicted after j* consecutive misses re-enters after t_regen.
//
// Scopes:
//   independent  the RTCT of the 2026-12-06 edition (method 'rtct' of network.ts): Poisson resident checks of
//                rate λ for every identity, event checks on use when the last on-time answer is older than
//                t_valid; a lookup at a stale Sybil waits for its event check. Adversary: one pool of M
//                channels (PoolServer, EDF) for all Sybils.
//   local        every victim checks all identities of its scope (its s eclipse Sybils) at its own Poisson
//                moments of rate λ; a table entry is used only with a token of the victim's latest pulse.
//   global       one beacon pulse stream of rate λ checks every live Sybil at once; an entry is used only
//                with a token of the latest pulse.
// Shared scopes: the M channels serve the batches in deadline order (FIFO, the window is the same for all);
// inside a batch the adversary answers its Sybils from the closest to the victim outward (in the global scope
// rank 1 of every victim first, then rank 2, ...). σ = 0 only (hash puzzles are parallel: fluid service at
// rate M, as in PulseServer).
// A lookup is hijacked when the closest usable entry of the table is a Sybil (the semantics of the
// derivative-attack run); 'full eclipse' additionally requires that the table holds no honest node.
// Honest nodes are always present and answer on time in the shared scopes (their misses never make a lookup
// hijacked, so they are not simulated); in the independent scope an honest target is never hijacked.
// Verdicts of a pulse take effect at the pulse (the Δ-long resolution delay, λΔ ≈ 0.6 % of the time, ignored).
// The Sybils join at 0; statistics cover [warmUp, warmUp + horizon) so that they start from a settled table.

import { CAL, t1 as t1Of } from '../params.ts';
import { Rng } from '../rng.ts';
import { EventQueue } from '../heap.ts';
import { PoolServer } from '../pool.ts';

export type EclipseScope = 'independent' | 'local' | 'global';

export interface EclipseConfig {
  seed: number;
  honest: number;
  victims: number; // V
  perVictim: number; // s
  background: number; // Sybils at random identifiers (network-wide presence)
  bucket: number; // B
  scope: EclipseScope;
  channels: number; // M unit channels
  m: number;
  lambda: number;
  window: number; // Δ
  advLatency: number;
  tValid: number; // independent scope only
  lookupInterval: number;
  useInterval: number; // independent scope only
  jStar: number;
  tRegen: number;
  horizon: number; // length of the statistics period [warmUp, warmUp + horizon)
  warmUp: number; // the attack starts at 0; lookups before warmUp are not counted
}

export interface EclipseResult {
  lookups: number;
  hijacked: number;
  fullEclipse: number; // hijacked lookups at a moment when the table held no honest node
  blocked: number; // independent: lookups dropped because the event check failed
  hijackedShare: number;
  fullEclipseShare: number;
  perVictimShare: number[];
  sybilEvictions: number;
  adversaryBusy: number; // unit-channel-seconds
  pulses: number;
}

const xor = (a: number, b: number): number => (a ^ b) >>> 0;

interface Syb {
  victim: number; // −1 for background
  id: number;
  alive: boolean;
  rejoinAt: number;
  streak: number;
  passedPulse: number; // time of the latest pulse passed (shared scopes), −inf if none
  lastOk: number; // independent: time of the latest on-time answer
  pendingEvent: boolean;
  waiting: number; // independent: lookups waiting for the event check
}

export class EclipseModel {
  readonly cfg: EclipseConfig;
  private rng: Rng;
  private victimId: number[] = [];
  private syb: Syb[] = [];
  private byVictim: number[][] = []; // Sybil indices of each victim, sorted by distance (fixed until re-entry)
  private t1: number;
  private lastPulse: number[]; // per victim (local) or [global]
  lookups = 0;
  hijacked = 0;
  fullEclipse = 0;
  blocked = 0;
  sybilEvictions = 0;
  busy = 0;
  pulses = 0;
  private perVictimLookups: number[];
  private perVictimHijacked: number[];

  constructor(cfg: EclipseConfig) {
    this.cfg = cfg;
    this.rng = new Rng(cfg.seed);
    this.t1 = t1Of(cfg.m);
    const idRng = this.rng.fork(1);
    for (let v = 0; v < cfg.victims; v++) this.victimId.push(idRng.nextU32());
    for (let v = 0; v < cfg.victims; v++) {
      const list: number[] = [];
      for (let r = 0; r < cfg.perVictim; r++) {
        list.push(this.syb.length);
        this.syb.push(this.newSyb(v, (this.victimId[v] ^ (idRng.nextU32() >>> 20)) >>> 0));
      }
      this.byVictim.push(list);
      this.sortVictim(v);
    }
    for (let b = 0; b < cfg.background; b++) this.syb.push(this.newSyb(-1, idRng.nextU32()));
    this.lastPulse = new Array(cfg.scope === 'local' ? cfg.victims : 1).fill(-Infinity);
    this.perVictimLookups = new Array(cfg.victims).fill(0);
    this.perVictimHijacked = new Array(cfg.victims).fill(0);
  }

  private newSyb(victim: number, id: number): Syb {
    return { victim, id, alive: true, rejoinAt: 0, streak: 0, passedPulse: -Infinity, lastOk: -Infinity, pendingEvent: false, waiting: 0 };
  }

  private sortVictim(v: number): void {
    const vid = this.victimId[v];
    this.byVictim[v].sort((a, b) => xor(this.syb[a].id, vid) - xor(this.syb[b].id, vid));
  }

  // Live Sybils in the victim's table: the B closest live ones (all eclipse Sybils are closer than any honest node).
  private table(v: number): number[] {
    const out: number[] = [];
    for (const s of this.byVictim[v]) {
      if (this.syb[s].alive) out.push(s);
      if (out.length === this.cfg.bucket) break;
    }
    return out;
  }

  private evict(s: number, t: number): void {
    const y = this.syb[s];
    y.alive = false;
    y.streak = 0;
    y.passedPulse = -Infinity;
    y.lastOk = -Infinity;
    y.pendingEvent = false;
    y.waiting = 0;
    y.rejoinAt = t + this.cfg.tRegen;
    this.sybilEvictions++;
  }

  private rejoinDue(t: number, idRng: Rng): void {
    for (let s = 0; s < this.syb.length; s++) {
      const y = this.syb[s];
      if (!y.alive && y.rejoinAt <= t) {
        y.alive = true;
        y.streak = 0;
        if (y.victim >= 0) {
          y.id = (this.victimId[y.victim] ^ (idRng.nextU32() >>> 20)) >>> 0;
          this.sortVictim(y.victim);
        } else y.id = idRng.nextU32();
      }
    }
  }

  run(): EclipseResult {
    return this.cfg.scope === 'independent' ? this.runIndependent() : this.runShared();
  }

  private result(): EclipseResult {
    return {
      lookups: this.lookups,
      hijacked: this.hijacked,
      fullEclipse: this.fullEclipse,
      blocked: this.blocked,
      hijackedShare: this.lookups ? this.hijacked / this.lookups : 0,
      fullEclipseShare: this.lookups ? this.fullEclipse / this.lookups : 0,
      perVictimShare: this.perVictimHijacked.map((h, v) => (this.perVictimLookups[v] ? h / this.perVictimLookups[v] : 0)),
      sybilEvictions: this.sybilEvictions,
      adversaryBusy: this.busy,
      pulses: this.pulses,
    };
  }

  // ---------------------------------------------------------------------------------------------
  private runShared(): EclipseResult {
    const { cfg } = this;
    const sch = this.rng.fork(2);
    const xRng = this.rng.fork(3);
    const idRng = this.rng.fork(4);
    type Ev = { k: 'pulse'; scope: number } | { k: 'lookup'; v: number };
    const q = new EventQueue<Ev>();
    const scopes = cfg.scope === 'local' ? cfg.victims : 1;
    const end = cfg.warmUp + cfg.horizon;
    for (let c = 0; c < scopes; c++) q.push(sch.exp(cfg.lambda), { k: 'pulse', scope: c });
    for (let v = 0; v < cfg.victims; v++) q.push(sch.exp(1 / cfg.lookupInterval), { k: 'lookup', v });
    let tau = 0; // the adversary's pool is busy until tau (fluid service at rate M)
    const rate = cfg.channels;
    while (q.peekTime() < end) {
      const { time: t, value: e } = q.pop()!;
      if (e.k === 'pulse') {
        if (t >= cfg.warmUp) this.pulses++;
        this.rejoinDue(t, idRng);
        this.lastPulse[e.scope] = t;
        // checked identities in the adversary's order of priority
        const order: number[] = [];
        const victims = cfg.scope === 'local' ? [e.scope] : Array.from({ length: cfg.victims }, (_, v) => v);
        const lists = victims.map((v) => this.byVictim[v].filter((s) => this.syb[s].alive));
        const depth = Math.max(0, ...lists.map((l) => l.length));
        for (let r = 0; r < depth; r++) for (const l of lists) if (r < l.length) order.push(l[r]);
        if (cfg.scope === 'global') for (let s = cfg.victims * cfg.perVictim; s < this.syb.length; s++) if (this.syb[s].alive) order.push(s);
        const deadline = t + cfg.window - cfg.advLatency;
        tau = Math.max(tau, t);
        for (const s of order) {
          const x = xRng.exp();
          let ok = false;
          if (rate > 0 && tau < deadline) {
            const need = (this.t1 * x) / rate;
            if (tau + need <= deadline) {
              tau += need;
              this.busy += this.t1 * x;
              ok = true;
            } else {
              this.busy += (deadline - tau) * rate;
              tau = deadline;
            }
          }
          const y = this.syb[s];
          if (ok) {
            y.streak = 0;
            y.passedPulse = t;
          } else if (++y.streak >= cfg.jStar) this.evict(s, t);
        }
        q.push(t + sch.exp(cfg.lambda), e);
      } else {
        const v = e.v;
        const tab = this.table(v);
        const last = this.lastPulse[cfg.scope === 'local' ? v : 0];
        if (t >= cfg.warmUp) {
          this.lookups++;
          this.perVictimLookups[v]++;
          // the closest usable entry: Sybils are closer than any honest node, honest entries are usable;
          // a table of B Sybils none of which holds a token of the latest pulse has no usable entry
          if (tab.some((s) => this.syb[s].passedPulse === last && last > -Infinity)) {
            this.hijacked++;
            this.perVictimHijacked[v]++;
            if (tab.length === cfg.bucket) this.fullEclipse++;
          } else if (tab.length === cfg.bucket) this.blocked++;
        }
        q.push(t + sch.exp(1 / cfg.lookupInterval), e);
      }
    }
    return this.result();
  }

  // ---------------------------------------------------------------------------------------------
  private runIndependent(): EclipseResult {
    const { cfg } = this;
    const sch = this.rng.fork(2);
    const idRng = this.rng.fork(4);
    const n = this.syb.length;
    const server = new PoolServer({
      channels: cfg.channels,
      window: cfg.window - cfg.advLatency,
      t1: this.t1,
      sigma: 0,
      jStar: cfg.jStar,
      policy: 'edf',
      rng: this.rng.fork(99),
      identities: n,
    });
    type Ev = { k: 'resident'; s: number } | { k: 'use'; s: number } | { k: 'lookup'; v: number } | { k: 'rejoin'; s: number };
    const q = new EventQueue<Ev>();
    const end = cfg.warmUp + cfg.horizon;
    for (let s = 0; s < n; s++) {
      q.push(sch.exp(cfg.lambda), { k: 'resident', s });
      q.push(sch.exp(1 / cfg.useInterval), { k: 'use', s });
    }
    for (let v = 0; v < cfg.victims; v++) q.push(sch.exp(1 / cfg.lookupInterval), { k: 'lookup', v });
    const apply = (outs: { identity: number; ok: boolean; evicted: boolean; isEvent: boolean; time: number }[]): void => {
      for (const o of outs) {
        const y = this.syb[o.identity];
        if (!y.alive) continue;
        if (o.isEvent) {
          y.pendingEvent = false;
          if (o.ok) {
            this.hijacked += y.waiting;
            if (y.victim >= 0) this.perVictimHijacked[y.victim] += y.waiting;
            if (y.victim >= 0 && this.table(y.victim).length === cfg.bucket) this.fullEclipse += y.waiting;
          } else this.blocked += y.waiting;
          y.waiting = 0;
        }
        if (o.ok) y.lastOk = o.time;
        if (o.evicted) {
          this.evict(o.identity, o.time);
          server.resetIdentity(o.identity);
          q.push(o.time + cfg.tRegen, { k: 'rejoin', s: o.identity });
        }
      }
    };
    const challenge = (s: number, isEvent: boolean, t: number): void => {
      const y = this.syb[s];
      if (!y.alive) return;
      if (isEvent) y.pendingEvent = true;
      apply(server.advanceTo(t));
      server.submit(s, isEvent);
    };
    while (q.peekTime() < end) {
      const { time: t, value: e } = q.pop()!;
      apply(server.advanceTo(t));
      if (e.k === 'resident') {
        challenge(e.s, false, t);
        q.push(t + sch.exp(cfg.lambda), e);
      } else if (e.k === 'use') {
        const y = this.syb[e.s];
        if (y.alive && !y.pendingEvent && t - y.lastOk > cfg.tValid) challenge(e.s, true, t);
        q.push(t + sch.exp(1 / cfg.useInterval), e);
      } else if (e.k === 'rejoin') {
        const y = this.syb[e.s];
        y.alive = true;
        y.lastOk = -Infinity;
        y.pendingEvent = false;
        if (y.victim >= 0) {
          y.id = (this.victimId[y.victim] ^ (idRng.nextU32() >>> 20)) >>> 0;
          this.sortVictim(y.victim);
        } else y.id = idRng.nextU32();
      } else {
        const v = e.v;
        const tab = this.table(v);
        const count = t >= cfg.warmUp;
        if (count) {
          this.lookups++;
          this.perVictimLookups[v]++;
        }
        if (tab.length > 0) {
          // the closest live entry is a Sybil (network.ts semantics: the lookup goes to table[0])
          const s = tab[0];
          const y = this.syb[s];
          if (t - y.lastOk <= cfg.tValid) {
            if (count) {
              this.hijacked++;
              this.perVictimHijacked[v]++;
              if (tab.length === cfg.bucket) this.fullEclipse++;
            }
          } else {
            if (count) y.waiting++;
            if (!y.pendingEvent) challenge(s, true, t);
          }
        }
        q.push(t + sch.exp(1 / cfg.lookupInterval), e);
      }
    }
    apply(server.advanceTo(end));
    this.busy = server.busyChannelSeconds;
    return this.result();
  }
}

export const eclipseDefaults = (over: Partial<EclipseConfig>): EclipseConfig => ({
  seed: 1,
  honest: 1000,
  victims: 1,
  perVictim: 16,
  background: 0,
  bucket: 8,
  scope: 'global',
  channels: 1,
  m: 22,
  lambda: 1 / 3600,
  window: 21.13,
  advLatency: 0,
  tValid: 83.9,
  lookupInterval: 60,
  useInterval: 600,
  jStar: CAL.jStar,
  tRegen: 24 * 3600,
  horizon: 24 * 3600,
  warmUp: 6 * 3600,
  ...over,
});
