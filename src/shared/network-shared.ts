// Shared check on the overlay network of the visual stand (concept of 2026-12-09, global check scope).
//
// The overlay, the victim, the placement of Sybils and the victim's routing table are those of
// src/network.ts, generated from the same seed with the same streams, so the two models draw the same
// network. What differs is the check:
//   * one beacon pulse stream, Poisson of rate λ, checks every live identity of the network at the same
//     moment with the same challenge (global scope);
//   * honest identities answer with R = d0 + gamma tail + t1(m)[σ + (1 − σ)X] (as in network.ts);
//   * the adversary serves all its live Sybils of a pulse with D = M unit channels (PulseServer: σ = 0
//     fluid earliest-deadline, σ = 1 with state transfer), in its order of priority: eclipse Sybils closest
//     to the victim first, then the rest; policy 'grey' (rotation in the grey zone, as strategy 'grey' of
//     scope.ts) answers first the identities closest to eviction (most consecutive misses), so that as many
//     identities as possible stay alive;
//   * influence quota Q_i = checks passed by identity i in the sliding window t_mat; an eviction resets it
//     (a fresh identity); the network starts established: honest identities mature their quota on the
//     pulses of (−t_mat, 0), Sybils join at 0 with zero quota;
//   * optional verifier committee of c members drawn by the beacon with replacement in proportion to the
//     quota (as scope.ts, committeeBy 'quota'): a captured committee (adversarial majority) rejects an honest
//     token and accepts a Sybil token computed late, up to the next pulse;
//   * a table entry is used only with the token of the latest resolved pulse (the pulse whose window has
//     closed) or a later one; a victim lookup goes to the closest usable entry of the B closest live nodes,
//     and is hijacked if that entry is a Sybil, blocked if no entry is usable.
// The model is a stepping simulator (runUntil) with the private hooks challenge / handle / note / verdict
// that src/ui/sim/instrument.ts observes. Official numbers come from the CLI experiments only.

import { CAL, t1 as t1Of, deltaMin, latencyScale } from '../params.ts';
import { Rng } from '../rng.ts';
import { EventQueue } from '../heap.ts';
import type { NetConfig, NodeState, Sample } from '../network.ts';
import { PulseServer } from './pulse.ts';

export interface SharedNetConfig extends Omit<NetConfig, 'method' | 'mEntry'> {
  method: 'shared';
  tMat: number; // quota window, s
  committee: number; // c, odd; 0 = the verifier's own verdict
  migrate: boolean; // σ = 1: state transfer between the adversary's channels
}

export const defaultSharedConfig = (seed = 20261210): SharedNetConfig => ({
  method: 'shared',
  seed,
  honest: 400,
  sybils: 400,
  eclipseSybils: 16,
  channels: 1,
  policy: 'edf',
  bucket: 8,
  m: 22,
  sigma: 0,
  lambda: 1 / 3600,
  useInterval: 600,
  lookupInterval: 60,
  tRegen: 24 * 3600,
  horizon: 48 * 3600,
  sampleEvery: 300,
  tMat: 24 * 3600,
  committee: 0,
  migrate: true,
});

export interface SharedSample extends Sample {
  pulses: number;
  quotaSybil: number;
  quotaHonest: number;
  influence: number; // Sybil share of the quota of live identities
  presence: number; // Sybil share of live identities
  blockedShare: number; // cumulative share of victim lookups with no usable entry
  captured: number; // cumulative captured committees
  honestRejected: number; // cumulative honest on-time tokens rejected by captured committees
}

export interface PulseInfo {
  index: number; // 1, 2, ... from t = 0
  time: number;
  honestChecked: number;
  sybilChecked: number;
  honestPassed: number;
  sybilPassed: number; // in the window or late through a captured committee
  sybilLate: number;
  sybilAnswered: number; // Sybils the adversary tried to answer (all live ones, or the grey-zone subset)
  captured: number; // captured committees at this pulse
  honestRejected: number;
  pAdv: number; // adversary's share of the sortition weight at the pulse
  resolved: boolean; // the window has closed
}

export interface CommitteeDraw {
  pulse: number; // pulse time
  members: number[]; // node indices (with replacement)
  captured: boolean;
}

type Ev =
  | { k: 'pulse' }
  | { k: 'resolve'; pulse: number; index: number }
  | { k: 'reply'; node: number; ok: boolean; pulse: number; index: number; late: boolean; rejected: boolean }
  | { k: 'lookup' }
  | { k: 'rejoin'; node: number }
  | { k: 'sample' };

const xorDist = (a: number, b: number): number => (a ^ b) >>> 0;

export class SharedNetwork {
  readonly cfg: SharedNetConfig;
  readonly nodes: NodeState[] = [];
  readonly victim = 0;
  readonly samples: SharedSample[] = [];
  readonly pulses: PulseInfo[] = []; // every pulse since t = 0
  now = 0;
  lookups = 0;
  hijacked = 0;
  blockedLookups = 0;
  sybilEvictions = 0;
  honestEvictions = 0;
  honestChecks = 0;
  honestMisses = 0;
  capturedTotal = 0;
  honestRejectedTotal = 0;
  busyChannelSeconds = 0;
  /** Time of the latest resolved pulse: an entry is usable with its token or a later one. */
  epoch = -Infinity;
  readonly eta: number; // adversary's advantage factor per unit channel: η = Δ·h_adv/2^m = Δ/t1 (t_skew = 0)
  private q = new EventQueue<Ev>();
  private rng: Rng;
  private beacon: Rng;
  private hon: Rng;
  private adv: Rng;
  private com: Rng;
  private sch: Rng;
  // `server` stays null: instrument.ts expects the field and reads Sybil verdicts from verdict() instead
  private server: null = null;
  private pulseServer: PulseServer;
  private window: number;
  private t1: number;
  private latScale = latencyScale();
  private sybilByResource: number[] = [];
  private nextPulseAt = 0;
  private pulseIndex = 0;
  // per node
  private streak: Int32Array;
  private quota: Int32Array;
  private serial: Int32Array;
  private token: Float64Array; // time of the latest pulse passed (−inf if none)
  private rejoinAt: Float64Array;
  private committees: (CommitteeDraw | null)[];
  private nextSerial = 0;
  private qAdv = 0;
  private qHon = 0;
  // quota records, FIFO in pulse time
  private recT: number[] = [];
  private recNode: number[] = [];
  private recSerial: number[] = [];
  private recHead = 0;

  constructor(cfg: SharedNetConfig) {
    if (cfg.committee > 0 && cfg.committee % 2 === 0) throw new Error('committee size must be odd');
    if (cfg.sigma !== 0 && cfg.sigma !== 1) throw new Error('the shared check is modelled for σ = 0 and σ = 1');
    this.cfg = cfg;
    this.rng = new Rng(cfg.seed);
    this.t1 = t1Of(cfg.m);
    this.window = deltaMin(cfg.m, cfg.sigma, cfg.lambda);
    this.eta = this.window / this.t1;
    this.pulseServer = new PulseServer(cfg.channels, 1, cfg.sigma as 0 | 1, this.t1, cfg.migrate);
    // identifiers: the same streams and order as network.ts
    const idRng = this.rng.fork(1);
    const victimId = idRng.nextU32();
    for (let i = 0; i < cfg.honest; i++) {
      this.nodes.push({ id: i === 0 ? victimId : idRng.nextU32(), sybil: false, alive: true, lastOk: -Infinity, pendingEvent: false, waitingLookups: 0, honestStreak: 0, evictions: 0, resource: -1 });
    }
    for (let r = 0; r < cfg.sybils; r++) {
      this.sybilByResource.push(this.nodes.length);
      this.nodes.push({ id: this.sybilId(r, idRng), sybil: true, alive: true, lastOk: -Infinity, pendingEvent: false, waitingLookups: 0, honestStreak: 0, evictions: 0, resource: r });
    }
    const n = this.nodes.length;
    this.streak = new Int32Array(n);
    this.quota = new Int32Array(n);
    this.serial = new Int32Array(n);
    for (let i = 0; i < n; i++) this.serial[i] = this.nextSerial++;
    this.token = new Float64Array(n).fill(-Infinity);
    this.rejoinAt = new Float64Array(n);
    this.committees = new Array(n).fill(null);
    this.sch = this.rng.fork(2);
    this.adv = this.rng.fork(3);
    this.com = this.rng.fork(4);
    this.hon = this.rng.fork(5);
    this.beacon = this.rng.fork(6);
    this.warmUp();
    this.q.push(this.nextPulseAt, { k: 'pulse' });
    this.q.push(this.sch.exp(1 / cfg.lookupInterval), { k: 'lookup' });
    this.q.push(0, { k: 'sample' });
  }

  get windowSeconds(): number {
    return this.window;
  }

  /** Not used by the shared check (no event stream); kept for the common interface of the stand. */
  get tValidSeconds(): number {
    return Number.NaN;
  }

  get done(): boolean {
    return this.now >= this.cfg.horizon;
  }

  get lastPulse(): PulseInfo | null {
    return this.pulses.length ? this.pulses[this.pulses.length - 1] : null;
  }

  quotaOf(node: number): number {
    return this.quota[node];
  }

  streakOf(node: number): number {
    return this.streak[node];
  }

  tokenOf(node: number): number {
    return this.token[node];
  }

  /** The entry holds the token of the latest resolved pulse (or a later one). */
  usable(node: number): boolean {
    return this.nodes[node].alive && this.token[node] >= this.epoch && this.epoch > -Infinity;
  }

  committeeOf(node: number): CommitteeDraw | null {
    return this.committees[node];
  }

  get quotaSybil(): number {
    return this.qAdv;
  }

  get quotaHonest(): number {
    return this.qHon;
  }

  get influence(): number {
    const tot = this.qAdv + this.qHon;
    return tot > 0 ? this.qAdv / tot : 0;
  }

  /** Tokens the adversary can deliver per pulse: ηM for σ = 0, ⌊ηM⌋ for σ = 1 with state transfer. */
  get capacityPerPulse(): number {
    const v = this.eta * this.cfg.channels;
    return this.cfg.sigma === 0 ? v : Math.floor(v + 1e-9);
  }

  /** Quota bound of claim 3: ηM / (ηM + (1 − ε)·k_h), with the measured honest passes per pulse for (1 − ε)·k_h. */
  influenceBound(honestPassesPerPulse: number): number {
    const a = this.capacityPerPulse;
    return a / (a + honestPassesPerPulse);
  }

  // Eclipse Sybils get identifiers sharing a long prefix with the victim (as network.ts).
  private sybilId(r: number, rng: Rng): number {
    if (r < this.cfg.eclipseSybils) return (this.nodes[this.victim].id ^ (rng.nextU32() >>> 20)) >>> 0;
    return rng.nextU32();
  }

  // B closest live nodes to the victim (XOR metric), as network.ts.
  routingTable(): number[] {
    const v = this.nodes[this.victim].id;
    const best: { i: number; d: number }[] = [];
    for (let i = 1; i < this.nodes.length; i++) {
      const n = this.nodes[i];
      if (!n.alive) continue;
      const d = xorDist(n.id, v);
      if (best.length < this.cfg.bucket || d < best[best.length - 1].d) {
        best.push({ i, d });
        best.sort((x, y) => x.d - y.d);
        if (best.length > this.cfg.bucket) best.pop();
      }
    }
    return best.map((b) => b.i);
  }

  private honestResponse(): number {
    const { cfg } = this;
    return CAL.d0 + this.hon.erlang(CAL.latencyShape, this.latScale) + this.t1 * (cfg.sigma + (1 - cfg.sigma) * this.hon.exp());
  }

  // ---- quota ----------------------------------------------------------------------------------------
  private addPass(t: number, node: number): void {
    this.recT.push(t);
    this.recNode.push(node);
    this.recSerial.push(this.serial[node]);
    this.quota[node]++;
    if (this.nodes[node].sybil) this.qAdv++;
    else this.qHon++;
  }

  private expire(t: number): void {
    const edge = t - this.cfg.tMat;
    while (this.recHead < this.recT.length && this.recT[this.recHead] <= edge) {
      const i = this.recNode[this.recHead];
      if (this.serial[i] === this.recSerial[this.recHead]) {
        this.quota[i]--;
        if (this.nodes[i].sybil) this.qAdv--;
        else this.qHon--;
      }
      this.recHead++;
    }
    if (this.recHead > 4096 && this.recHead * 2 > this.recT.length) {
      this.recT.splice(0, this.recHead);
      this.recNode.splice(0, this.recHead);
      this.recSerial.splice(0, this.recHead);
      this.recHead = 0;
    }
  }

  // A fresh identity in this slot: zero quota, no token.
  private resetIdentity(node: number): void {
    if (this.nodes[node].sybil) this.qAdv -= this.quota[node];
    else this.qHon -= this.quota[node];
    this.quota[node] = 0;
    this.serial[node] = this.nextSerial++;
    this.token[node] = -Infinity;
    this.streak[node] = 0;
  }

  // ---- pulses -----------------------------------------------------------------------------------------
  // Honest-only pulses on (−t_mat, 0): the network is established when the attack starts.
  private warmUp(): void {
    const { cfg } = this;
    let t = -cfg.tMat + this.beacon.exp(cfg.lambda);
    while (t < 0) {
      this.expire(t);
      for (let i = 0; i < cfg.honest; i++) {
        const ok = this.honestResponse() <= this.window;
        if (ok) {
          this.streak[i] = 0;
          this.token[i] = t;
          this.addPass(t, i);
        } else if (++this.streak[i] >= CAL.jStar) this.resetIdentity(i);
      }
      this.epoch = t;
      t += this.beacon.exp(cfg.lambda);
    }
    this.nextPulseAt = t;
  }

  // Sortition: c members with replacement in proportion to the quota of live identities (by identity when
  // no live identity has quota).
  private sortition(cum: Float64Array, idx: Int32Array, n: number): { members: number[]; adv: number } {
    const c = this.cfg.committee;
    const total = n ? cum[n - 1] : 0;
    const members: number[] = [];
    let adv = 0;
    for (let j = 0; j < c; j++) {
      const u = this.com.uniform() * total;
      let lo = 0;
      let hi = n - 1;
      while (lo < hi) {
        const mid = (lo + hi) >> 1;
        if (cum[mid] > u) hi = mid;
        else lo = mid + 1;
      }
      const node = idx[lo];
      members.push(node);
      if (this.nodes[node].sybil) adv++;
    }
    return { members, adv };
  }

  // Instrumented hook: one identity receives the pulse's challenge.
  private challenge(node: number, _isEvent: boolean): void {
    this.note('check', node);
  }

  private pulse(): void {
    const { cfg } = this;
    const t = this.now;
    this.expire(t);
    this.pulseIndex++;
    const next = t + this.beacon.exp(cfg.lambda);
    this.nextPulseAt = next;
    const n = this.nodes.length;
    // sortition weights at the pulse
    const cum = new Float64Array(n);
    const idx = new Int32Array(n);
    let m = 0;
    let acc = 0;
    let advW = 0;
    const byQuota = this.qAdv + this.qHon > 0;
    for (let i = 0; i < n; i++) {
      if (!this.nodes[i].alive) continue;
      const w = byQuota ? this.quota[i] : 1;
      if (w <= 0) continue;
      acc += w;
      if (this.nodes[i].sybil) advW += w;
      cum[m] = acc;
      idx[m] = i;
      m++;
    }
    const pAdv = acc > 0 ? advW / acc : 0;
    const info: PulseInfo = { index: this.pulseIndex, time: t, honestChecked: 0, sybilChecked: 0, honestPassed: 0, sybilPassed: 0, sybilLate: 0, sybilAnswered: 0, captured: 0, honestRejected: 0, pAdv, resolved: false };
    this.pulses.push(info);
    const draw = (node: number): boolean => {
      if (cfg.committee <= 0) return false;
      const { members, adv } = this.sortition(cum, idx, m);
      const captured = adv > (cfg.committee - 1) / 2;
      this.committees[node] = { pulse: t, members, captured };
      if (captured) {
        info.captured++;
        this.capturedTotal++;
      }
      return captured;
    };
    // honest identities
    for (let i = 0; i < cfg.honest; i++) {
      this.challenge(i, false);
      info.honestChecked++;
      this.honestChecks++;
      const r = this.honestResponse();
      const ontime = r <= this.window;
      const captured = draw(i);
      const ok = ontime && !captured;
      this.q.push(t + (ok ? r : this.window), { k: 'reply', node: i, ok, pulse: t, index: this.pulseIndex, late: false, rejected: ontime && captured });
    }
    // Sybils: the adversary's order of priority (eclipse Sybils closest to the victim first)
    const v = this.nodes[this.victim].id;
    const live: number[] = [];
    for (let r = 0; r < cfg.sybils; r++) {
      const node = this.sybilByResource[r];
      if (this.nodes[node].alive) live.push(node);
    }
    const ecl = (node: number) => this.nodes[node].resource < cfg.eclipseSybils;
    const grey = cfg.policy === 'grey';
    live.sort((a, b) => {
      if (grey && this.streak[a] !== this.streak[b]) return this.streak[b] - this.streak[a];
      const ea = ecl(a);
      const eb = ecl(b);
      if (ea !== eb) return ea ? -1 : 1;
      if (ea) return xorDist(this.nodes[a].id, v) - xorDist(this.nodes[b].id, v);
      return a - b;
    });
    // the adversary's own latency is taken as 0 (worst case for the defender, as in the official shared runs)
    const inWindow = this.window;
    const attEnd = next - t;
    const early: number[] = [];
    const late: number[] = [];
    const xs = new Map<number, number>();
    const cap = new Map<number, boolean>();
    for (const node of live) {
      this.challenge(node, false);
      info.sybilChecked++;
      const x = this.adv.exp();
      const captured = draw(node);
      info.sybilAnswered++;
      xs.set(node, x);
      cap.set(node, captured);
      (captured && attEnd > inWindow ? late : early).push(node);
    }
    this.pulseServer.start();
    const serve = (node: number, d: number) => {
      const ok = this.pulseServer.serve(d, xs.get(node)!);
      const finish = this.pulseServer.finish;
      const isLate = ok && finish > inWindow + 1e-12;
      const at = ok ? t + finish : t + this.window;
      this.q.push(at, { k: 'reply', node, ok, pulse: t, index: this.pulseIndex, late: isLate, rejected: false });
    };
    for (const node of early) serve(node, inWindow);
    for (const node of late) serve(node, attEnd);
    this.busyChannelSeconds += this.pulseServer.busy;
    this.q.push(t + this.window, { k: 'resolve', pulse: t, index: this.pulseIndex });
    this.q.push(next, { k: 'pulse' });
  }

  // Instrumented hook: the final verdict on one identity's token for a pulse.
  private verdict(node: number, ok: boolean, rt: number, late: boolean, rejected: boolean, pulse: number, index: number): void {
    void rt;
    const n = this.nodes[node];
    if (!n.alive) return;
    const info = this.pulses[index - 1];
    if (ok) {
      this.streak[node] = 0;
      this.token[node] = pulse;
      n.lastOk = this.now;
      this.addPass(pulse, node);
      if (info) {
        if (n.sybil) {
          info.sybilPassed++;
          if (late) info.sybilLate++;
        } else info.honestPassed++;
      }
      return;
    }
    if (!n.sybil) {
      this.honestMisses++;
      if (rejected) {
        this.honestRejectedTotal++;
        if (info) info.honestRejected++;
      }
    }
    if (++this.streak[node] < CAL.jStar) return;
    n.evictions++;
    if (n.sybil) {
      n.alive = false;
      this.sybilEvictions++;
      this.resetIdentity(node);
      this.rejoinAt[node] = this.now + this.cfg.tRegen;
      this.note('evict', node);
      this.q.push(this.now + this.cfg.tRegen, { k: 'rejoin', node });
    } else {
      this.honestEvictions++;
      this.resetIdentity(node); // false eviction: the honest node re-enters at once with a fresh identity
      this.note('evict', node);
    }
  }

  private note(_kind: string, _node: number): void {
    // observed by the visual stand (instrument.ts)
  }

  runUntil(t: number): void {
    const end = Math.min(t, this.cfg.horizon);
    while (this.q.peekTime() <= end) {
      const { time, value: e } = this.q.pop()!;
      this.now = time;
      this.handle(e);
    }
    this.now = end;
  }

  private handle(e: Ev): void {
    const { cfg } = this;
    switch (e.k) {
      case 'pulse':
        this.pulse();
        break;
      case 'resolve': {
        this.epoch = e.pulse;
        const info = this.pulses[e.index - 1];
        if (info) info.resolved = true;
        break;
      }
      case 'reply':
        this.verdict(e.node, e.ok, this.now - e.pulse, e.late, e.rejected, e.pulse, e.index);
        break;
      case 'lookup': {
        const table = this.routingTable();
        if (table.length) {
          this.lookups++;
          const target = table.find((i) => this.usable(i));
          if (target === undefined) {
            this.blockedLookups++;
            this.note('lookupBlocked', this.victim);
          } else {
            if (this.nodes[target].sybil) this.hijacked++;
            this.note('lookup', target);
          }
        }
        this.q.push(this.now + this.sch.exp(1 / cfg.lookupInterval), e);
        break;
      }
      case 'rejoin': {
        const n = this.nodes[e.node];
        n.alive = true;
        n.lastOk = -Infinity;
        n.id = this.sybilId(n.resource, this.sch);
        this.streak[e.node] = 0;
        this.note('join', e.node);
        break;
      }
      case 'sample': {
        let aliveHonest = 0;
        let aliveSybil = 0;
        for (const n of this.nodes) if (n.alive) n.sybil ? aliveSybil++ : aliveHonest++;
        const table = this.routingTable();
        const tot = this.qAdv + this.qHon;
        this.samples.push({
          time: this.now,
          aliveHonest,
          aliveSybil,
          victimSybilSlots: table.filter((i) => this.nodes[i].sybil).length,
          hijackedShare: this.lookups ? this.hijacked / this.lookups : 0,
          sybilEvictions: this.sybilEvictions,
          honestEvictions: this.honestEvictions,
          adversaryBusy: this.busyChannelSeconds,
          pulses: this.pulses.length,
          quotaSybil: this.qAdv,
          quotaHonest: this.qHon,
          influence: tot > 0 ? this.qAdv / tot : 0,
          presence: aliveSybil / Math.max(1, aliveSybil + aliveHonest),
          blockedShare: this.lookups ? this.blockedLookups / this.lookups : 0,
          captured: this.capturedTotal,
          honestRejected: this.honestRejectedTotal,
        });
        this.q.push(this.now + cfg.sampleEvery, e);
        break;
      }
    }
  }

  summary() {
    const s = this.samples;
    const avg = (f: (x: SharedSample) => number): number => s.reduce((a, x) => a + f(x), 0) / Math.max(1, s.length);
    return {
      method: this.cfg.method,
      channels: this.cfg.channels,
      sybilShareNetwork: avg((x) => x.presence),
      influenceShare: avg((x) => x.influence),
      victimSybilSlots: avg((x) => x.victimSybilSlots) / this.cfg.bucket,
      hijackedLookupShare: this.lookups ? this.hijacked / this.lookups : 0,
      blockedLookupShare: this.lookups ? this.blockedLookups / this.lookups : 0,
      sybilEvictions: this.sybilEvictions,
      honestFalseEvictions: this.honestEvictions,
      pulses: this.pulses.length,
      // honest load: checks per honest node per second times mean solve time on the slowest node
      honestLoad: this.now > 0 ? (this.honestChecks / this.cfg.honest / this.now) * this.t1 : 0,
    };
  }
}
