// Scope model: influence of an adversary in one check scope (all identities whose influence is
// aggregated in one decision: a vote, a quorum, the routing tables of a network).
//
// Honest identities: H, each on its own device of the slowest admissible speed h_min (conservative for
// false rejections), answering every check with R = d0 + gamma tail + t1(m)[σ + (1 − σ)X].
// Adversary: S Sybil identities (re-created after eviction, after t_regen) served by D devices of speed
// r = h_adv / h_min (D·r unit channels).
//
// Schedules:
//   shared-random    beacon pulses, Poisson of rate λ: every live identity gets the same challenge at once
//   shared-periodic  pulses every 1/λ with a known phase (periodic windows with a common deadline)
//   independent      each identity has its own Poisson stream of rate λ (the schedule of the 2026-12-06 edition)
// Influence:
//   identity   one identity, one vote (weight 1 for every live identity)
//   quota      weight = Q_i, the number of checks passed in the sliding window t_mat (influence quota)
// Committee (shared schedules only): the verdict on each identity's token is the majority of c verifiers
// drawn by the beacon, with replacement, in proportion to the weight (quota, or 1 per identity).
// c = 0 means the scope's own honest verifier. Honest members attest timeliness by their own clock;
// adversarial members confirm every Sybil token and reject every honest one. Tokens are publicly verifiable
// (ПРИПУЩЕНО), so a captured committee can only accept a Sybil token computed late, before the attestation
// closes t_att after the pulse ('next': at the next pulse).
// The attack starts at t = 0 on an established network: during the warm-up (−t_mat, 0) only honest
// identities exist and mature their quota; Sybils join at t = 0 with zero quota.

import { CAL, t1 as t1Of, latencyScale } from '../params.ts';
import { Rng } from '../rng.ts';
import { PoolServer } from '../pool.ts';
import { PulseServer } from './pulse.ts';
import { gammaFn } from './stats.ts';

export type ScopeSchedule = 'shared-random' | 'shared-periodic' | 'independent';
export type Weighting = 'identity' | 'quota';
// focus: fixed priority, the same identities are answered every pulse;
// rotate: round robin over all identities; grey: identities closest to eviction first (keeps most alive);
// random: a fresh random order at every pulse.
export type Strategy = 'focus' | 'rotate' | 'grey' | 'random';

export interface ScopeConfig {
  seed: number;
  honest: number;
  sybils: number;
  schedule: ScopeSchedule;
  lambda: number;
  m: number;
  sigma: 0 | 1;
  window: number; // Δ on the verifier's clock
  tSkew: number; // spread of pulse receipt times, s
  devices: number;
  speed: number;
  migrate: boolean; // σ = 1: sequential state may move between the adversary's devices
  jStar: number;
  tMat: number;
  weighting: Weighting;
  committee: number; // c, odd; 0 = the scope's own honest verifier
  committeeBy: 'quota' | 'identity'; // sortition tickets: one per unit of quota, or one per live identity
  tAtt: number | 'next';
  strategy: Strategy;
  tRegen: number; // Infinity: an evicted Sybil never re-enters
  advLatency: number; // adversary's own network latency, s (0: worst case for the defender)
  horizon: number;
  sampleEvery: number; // independent schedule only
  // Honest churn (shared schedules only): each honest node alternates online and offline periods drawn from
  // Weibull laws with a common shape; an offline node misses the pulses. After an eviction while offline
  // the node re-registers (fresh identity, zero quota) at the first pulse it is online again.
  churn?: { shape: number; meanOn: number; meanOff: number; burnIn: number };
  // Quota at eviction. 'reset' (default): the slot gets a fresh identity with zero quota. 'keep': Q_i counts
  // the checks key i passed in the window t_mat regardless of evictions; while evicted the identity neither
  // votes nor is drawn to committees (its quota is out of the totals), and on return its quota is the passed
  // checks still in the window. The re-entry delay t_regen is unchanged.
  quotaOnEviction?: 'reset' | 'keep';
}

export interface ChurnStats {
  presentChecks: number; // checks of online honest nodes, t ≥ 0
  presentMisses: number;
  absentChecks: number; // checks of registered offline honest nodes, t ≥ 0
  evictAllPresent: number; // all j* missed pulses while online (false evictions)
  evictMixedPresentAtEnd: number; // streak mixes offline and online misses, online at the eviction pulse
  evictMixedAbsentAtEnd: number;
  evictAllAbsent: number; // all j* missed pulses while offline (legitimate)
  onlineNodePulses: number; // Σ over pulses t ≥ 0 of online honest nodes
  pulses: number; // pulses with t ≥ 0
}

export interface PulseRecord {
  time: number;
  advPasses: number; // Sybil tokens accepted at this pulse (in the window or late via a captured committee)
  advLate: number; // of them accepted late through a captured committee
  honestPasses: number;
  honestRejectedByCommittee: number;
  capturedCommittees: number; // committees with an adversarial majority (over all checked identities)
  checked: number; // identities checked at this pulse (honest + Sybil)
  expectedCaptures: number; // Σ over checked identities of P(Bin(c, pAdv) > c/2)
  pAdv: number; // adversary's share of the selection weight at the pulse
  advAlive: number;
  honestAlive: number;
  quotaAdv: number;
  quotaHonest: number;
  influence: number; // adversary's share of the decision weight after the pulse
  presence: number; // adversary's share of live identities
  voters: number; // adversary's share of live identities that passed at least one check (one identity, one vote)
  advBusy: number; // unit-channel-seconds spent
}

export interface ScopeResult {
  cfg: ScopeConfig;
  t1: number;
  pulses: PulseRecord[];
  sybilEvictions: number;
  honestEvictions: number;
  honestChecks: number;
  honestMisses: number;
  advChecks: number;
  advPassesTotal: number;
  churn?: ChurnStats;
}

const BIG = 1e300;

export class Scope {
  readonly cfg: ScopeConfig;
  readonly t1: number;
  readonly n: number;
  private alive: Uint8Array;
  private streak: Int32Array;
  private serial: Int32Array;
  private quota: Int32Array;
  private rejoinAt: Float64Array;
  private everPassed: Uint8Array;
  private advVoters = 0;
  private honVoters = 0;
  private nextSerial = 0;
  private qAdv = 0;
  private qHon = 0;
  private advAlive = 0;
  // quota records, FIFO in time order
  private recT = new Float64Array(1024);
  private recSlot = new Int32Array(1024);
  private recSerial = new Int32Array(1024);
  private head = 0;
  private tail = 0;
  private latScale = latencyScale();
  private rotateOffset = 0;
  private streakPresent: Int32Array;
  private online: Uint8Array;
  private toggleAt: Float64Array;
  private registered: Uint8Array;
  private honestRegistered: number;
  private churnStats: ChurnStats = { presentChecks: 0, presentMisses: 0, absentChecks: 0, evictAllPresent: 0, evictMixedPresentAtEnd: 0, evictMixedAbsentAtEnd: 0, evictAllAbsent: 0, onlineNodePulses: 0, pulses: 0 };
  sybilEvictions = 0;
  honestEvictions = 0;
  honestChecks = 0;
  honestMisses = 0;
  advChecks = 0;
  advPassesTotal = 0;

  constructor(cfg: ScopeConfig) {
    if (cfg.committee > 0 && cfg.committee % 2 === 0) throw new Error('committee size must be odd');
    if (cfg.committee > 0 && cfg.schedule === 'independent') throw new Error('committee is modelled for shared schedules only');
    this.cfg = cfg;
    this.t1 = t1Of(cfg.m);
    this.n = cfg.honest + cfg.sybils;
    this.alive = new Uint8Array(this.n);
    this.streak = new Int32Array(this.n);
    this.serial = new Int32Array(this.n);
    this.quota = new Int32Array(this.n);
    this.rejoinAt = new Float64Array(this.n);
    this.everPassed = new Uint8Array(this.n);
    for (let i = 0; i < this.n; i++) this.serial[i] = this.nextSerial++;
    for (let i = 0; i < cfg.honest; i++) this.alive[i] = 1;
    for (let i = cfg.honest; i < this.n; i++) this.rejoinAt[i] = 0; // Sybils join at t = 0
    this.streakPresent = new Int32Array(this.n);
    this.online = new Uint8Array(cfg.honest).fill(1);
    this.toggleAt = new Float64Array(cfg.honest).fill(BIG);
    this.registered = new Uint8Array(cfg.honest).fill(1);
    this.honestRegistered = cfg.honest;
    if (cfg.churn) {
      if (cfg.schedule === 'independent') throw new Error('churn is modelled for shared schedules only');
      const { shape, meanOn, meanOff, burnIn } = cfg.churn;
      const rng = new Rng(cfg.seed).fork(7);
      const scaleOn = meanOn / gammaFn(1 + 1 / shape);
      const scaleOff = meanOff / gammaFn(1 + 1 / shape);
      this.churnSample = (on: boolean): number => (on ? scaleOn : scaleOff) * rng.exp() ** (1 / shape);
      const t0 = -cfg.tMat - burnIn;
      const a = meanOn / (meanOn + meanOff);
      for (let i = 0; i < cfg.honest; i++) {
        this.online[i] = rng.uniform() < a ? 1 : 0;
        this.toggleAt[i] = t0 + this.churnSample(this.online[i] === 1);
      }
    }
  }

  private churnSample: (on: boolean) => number = () => BIG;

  private advanceChurn(i: number, t: number): void {
    while (this.toggleAt[i] <= t) {
      this.online[i] ^= 1;
      this.toggleAt[i] += this.churnSample(this.online[i] === 1);
    }
  }

  private isSybil(slot: number): boolean {
    return slot >= this.cfg.honest;
  }

  private addPass(t: number, slot: number): void {
    if (this.tail === this.recT.length) {
      // compact or grow
      const live = this.tail - this.head;
      if (this.head > live) {
        this.recT.copyWithin(0, this.head, this.tail);
        this.recSlot.copyWithin(0, this.head, this.tail);
        this.recSerial.copyWithin(0, this.head, this.tail);
      } else {
        const g = <T extends Float64Array | Int32Array>(a: T, C: new (n: number) => T): T => {
          const b = new C(a.length * 2);
          b.set(a.subarray(this.head, this.tail));
          return b;
        };
        this.recT = g(this.recT, Float64Array);
        this.recSlot = g(this.recSlot, Int32Array);
        this.recSerial = g(this.recSerial, Int32Array);
      }
      this.tail = live;
      this.head = 0;
    }
    this.recT[this.tail] = t;
    this.recSlot[this.tail] = slot;
    this.recSerial[this.tail] = this.serial[slot];
    this.tail++;
    this.quota[slot]++;
    if (this.isSybil(slot)) this.qAdv++;
    else this.qHon++;
    if (!this.everPassed[slot]) {
      this.everPassed[slot] = 1;
      if (this.isSybil(slot)) this.advVoters++;
      else this.honVoters++;
    }
  }

  private expire(t: number): void {
    const edge = t - this.cfg.tMat;
    while (this.head < this.tail && this.recT[this.head] <= edge) {
      const s = this.recSlot[this.head];
      if (this.serial[s] === this.recSerial[this.head]) {
        this.quota[s]--;
        if (this.live(s)) {
          if (this.isSybil(s)) this.qAdv--;
          else this.qHon--;
        }
      }
      this.head++;
    }
  }

  // Counted in the influence totals: a live Sybil, a registered honest node.
  private live(slot: number): boolean {
    return this.isSybil(slot) ? this.alive[slot] === 1 : this.registered[slot] === 1;
  }

  private get keepQuota(): boolean {
    return this.cfg.quotaOnEviction === 'keep';
  }

  // Back in the totals after an eviction under 'keep' (a revived Sybil, a re-registered honest node).
  private restoreQuota(slot: number): void {
    const q = this.quota[slot];
    if (this.isSybil(slot)) this.qAdv += q;
    else this.qHon += q;
    if (q > 0 && !this.everPassed[slot]) {
      this.everPassed[slot] = 1;
      if (this.isSybil(slot)) this.advVoters++;
      else this.honVoters++;
    }
  }

  // Identity in this slot is evicted; 'reset': the slot gets a fresh identity (zero quota).
  private evict(t: number, slot: number): void {
    if (this.keepQuota) {
      this.evictKeep(t, slot);
      return;
    }
    const q = this.quota[slot];
    if (this.everPassed[slot]) {
      this.everPassed[slot] = 0;
      if (this.isSybil(slot)) this.advVoters--;
      else this.honVoters--;
    }
    if (this.isSybil(slot)) {
      this.qAdv -= q;
      this.sybilEvictions++;
      this.alive[slot] = 0;
      this.advAlive--;
      this.rejoinAt[slot] = t + this.cfg.tRegen;
    } else {
      this.qHon -= q;
      this.honestEvictions++; // false eviction; the honest node re-enters at once with a new identity
    }
    this.quota[slot] = 0;
    this.streak[slot] = 0;
    this.streakPresent[slot] = 0;
    this.serial[slot] = this.nextSerial++;
  }

  // 'keep': the key keeps its passed checks; it leaves the totals while it is out (evicted Sybil until
  // t_regen, honest node evicted while offline until it is back; an honest node evicted while online
  // re-enters at once and never leaves the totals).
  private evictKeep(t: number, slot: number): void {
    const leaves = this.isSybil(slot) || !this.registered[slot];
    if (leaves && this.everPassed[slot]) {
      this.everPassed[slot] = 0;
      if (this.isSybil(slot)) this.advVoters--;
      else this.honVoters--;
    }
    if (this.isSybil(slot)) {
      this.qAdv -= this.quota[slot];
      this.sybilEvictions++;
      this.alive[slot] = 0;
      this.advAlive--;
      this.rejoinAt[slot] = t + this.cfg.tRegen;
    } else {
      if (leaves) this.qHon -= this.quota[slot];
      this.honestEvictions++;
    }
    this.streak[slot] = 0;
    this.streakPresent[slot] = 0;
  }

  // present = false: an offline honest node missed the pulse (churn only).
  private miss(t: number, slot: number, present = true): void {
    this.streak[slot]++;
    if (present) this.streakPresent[slot]++;
    if (this.streak[slot] < this.cfg.jStar) return;
    if (this.cfg.churn && !this.isSybil(slot)) {
      if (t >= 0) {
        const cs = this.churnStats;
        const sp = this.streakPresent[slot];
        if (sp === this.streak[slot]) cs.evictAllPresent++;
        else if (sp === 0) cs.evictAllAbsent++;
        else if (present) cs.evictMixedPresentAtEnd++;
        else cs.evictMixedAbsentAtEnd++;
      }
      if (!present) {
        this.registered[slot] = 0;
        this.honestRegistered--;
      }
    }
    this.evict(t, slot);
  }

  private revive(s: number): void {
    this.alive[s] = 1;
    this.advAlive++;
    this.streak[s] = 0;
    if (this.keepQuota) {
      this.restoreQuota(s);
      return;
    }
    this.serial[s] = this.nextSerial++;
    this.quota[s] = 0;
  }

  private rejoin(t: number): void {
    const { cfg } = this;
    for (let s = cfg.honest; s < this.n; s++) if (!this.alive[s] && this.rejoinAt[s] <= t) this.revive(s);
  }

  // Adversary priority among identities with equal deadlines, in O(S); order holds live slots in index order.
  private prioritise(order: number[], rng: Rng): void {
    const { cfg } = this;
    if (cfg.strategy === 'rotate') {
      let cut = 0;
      while (cut < order.length && order[cut] < this.rotateOffset) cut++;
      const head = order.slice(cut);
      for (let j = 0; j < cut; j++) head.push(order[j]);
      for (let j = 0; j < order.length; j++) order[j] = head[j];
    } else if (cfg.strategy === 'grey') {
      const buckets: number[][] = Array.from({ length: cfg.jStar }, () => []);
      for (const k of order) buckets[Math.min(cfg.jStar - 1, this.streak[cfg.honest + k])].push(k);
      let w = 0;
      for (let b = cfg.jStar - 1; b >= 0; b--) for (const k of buckets[b]) order[w++] = k;
    } else if (cfg.strategy === 'random') {
      for (let j = order.length - 1; j > 0; j--) {
        const i = rng.int(j + 1);
        const tmp = order[i];
        order[i] = order[j];
        order[j] = tmp;
      }
    }
  }

  private honestResponse(rng: Rng): number {
    const { cfg } = this;
    return CAL.d0 + rng.erlang(CAL.latencyShape, this.latScale) + this.t1 * (cfg.sigma + (1 - cfg.sigma) * rng.exp());
  }

  private weightShare(): number {
    const { cfg } = this;
    const h = this.honestRegistered;
    if (cfg.committeeBy === 'quota') {
      const tot = this.qAdv + this.qHon;
      return tot > 0 ? this.qAdv / tot : this.advAlive / (this.advAlive + h);
    }
    return this.advAlive / (this.advAlive + h);
  }

  private record(t: number, extra: Omit<PulseRecord, 'time' | 'advAlive' | 'honestAlive' | 'quotaAdv' | 'quotaHonest' | 'influence' | 'presence' | 'voters'>): PulseRecord {
    const { cfg } = this;
    const presence = this.advAlive / (this.advAlive + this.honestRegistered);
    const tot = this.qAdv + this.qHon;
    const vTot = this.advVoters + this.honVoters;
    const voters = vTot > 0 ? this.advVoters / vTot : 0;
    const influence = cfg.weighting === 'quota' ? (tot > 0 ? this.qAdv / tot : 0) : voters;
    return { time: t, ...extra, advAlive: this.advAlive, honestAlive: this.honestRegistered, quotaAdv: this.qAdv, quotaHonest: this.qHon, influence, presence, voters };
  }

  run(): ScopeResult {
    return this.cfg.schedule === 'independent' ? this.runIndependent() : this.runShared();
  }

  // Pulse times on (−t_mat, horizon).
  private pulseTimes(rng: Rng): number[] {
    const { cfg } = this;
    const out: number[] = [];
    if (cfg.schedule === 'shared-random') {
      let t = -cfg.tMat + rng.exp(cfg.lambda);
      while (t < cfg.horizon) {
        out.push(t);
        t += rng.exp(cfg.lambda);
      }
    } else {
      const period = 1 / cfg.lambda;
      let t = -cfg.tMat + rng.uniform() * period;
      while (t < cfg.horizon) {
        out.push(t);
        t += period;
      }
    }
    return out;
  }

  private runShared(): ScopeResult {
    const { cfg } = this;
    const root = new Rng(cfg.seed);
    const beacon = root.fork(1);
    const hon = root.fork(2);
    const adv = root.fork(3);
    const com = root.fork(4);
    const skew = root.fork(5);
    const orderRng = root.fork(6);
    const times = this.pulseTimes(beacon);
    const server = new PulseServer(cfg.devices, cfg.speed, cfg.sigma, this.t1, cfg.migrate);
    const pulses: PulseRecord[] = [];
    const S = cfg.sybils;
    const xs = new Float64Array(S);
    const dl = new Float64Array(S);
    const win = new Float64Array(S);
    const pri = new Float64Array(S);
    const order: number[] = [];
    const captured = new Uint8Array(S);
    for (let p = 0; p < times.length; p++) {
      const t = times[p];
      this.expire(t);
      if (t >= 0) this.rejoin(t);
      // committee: c members drawn with replacement in proportion to the weight; an adversarial member is
      // a draw that lands on adversarial weight. qCap = P(Bin(c, pAdv) > c/2) is kept for comparison only.
      const pAdv = this.weightShare();
      let qCap = 0;
      if (cfg.committee > 0) {
        const c = cfg.committee;
        let term = (1 - pAdv) ** c; // P(Bin = 0)
        for (let a = 0; a <= c; a++) {
          if (a > (c - 1) / 2) qCap += term;
          term = a < c ? (term * (c - a) * pAdv) / ((a + 1) * Math.max(1e-300, 1 - pAdv)) : 0;
        }
        if (pAdv >= 1) qCap = 1;
        if (pAdv <= 0) qCap = 0;
      }
      let capturedCount = 0;
      let checked = 0;
      const half = (cfg.committee - 1) / 2;
      const drawCaptured = (): boolean => {
        let a = 0;
        for (let j = 0; j < cfg.committee; j++) if (com.uniform() < pAdv) a++;
        return a > half;
      };
      // honest identities
      let honestPasses = 0;
      let honestRejected = 0;
      const honestPassSlots: number[] = [];
      const cs = this.churnStats;
      if (cfg.churn && t >= 0) cs.pulses++;
      for (let i = 0; i < cfg.honest; i++) {
        if (cfg.churn) {
          this.advanceChurn(i, t);
          if (!this.online[i]) {
            if (this.registered[i]) {
              if (t >= 0) cs.absentChecks++;
              this.miss(t, i, false);
            }
            continue;
          }
          if (!this.registered[i]) {
            this.registered[i] = 1;
            this.honestRegistered++;
            if (this.keepQuota) this.restoreQuota(i);
          }
          if (t >= 0) cs.onlineNodePulses++;
        }
        const r = this.honestResponse(hon);
        const u = cfg.tSkew > 0 ? skew.uniform() * cfg.tSkew : 0;
        const v = cfg.tSkew > 0 ? skew.uniform() * cfg.tSkew : 0;
        const cap = cfg.committee > 0 && drawCaptured();
        if (cap) capturedCount++;
        checked++;
        this.honestChecks++;
        const ontime = u + r - v <= cfg.window;
        if (cfg.churn && t >= 0) cs.presentChecks++;
        if (ontime && !cap) {
          honestPasses++;
          honestPassSlots.push(i);
        } else {
          if (cap && ontime) honestRejected++;
          this.honestMisses++;
          if (cfg.churn && t >= 0) cs.presentMisses++;
          this.miss(t, i);
        }
      }
      for (const i of honestPassSlots) {
        this.streak[i] = 0;
        this.streakPresent[i] = 0;
        this.addPass(t, i);
      }
      // adversary
      let advPasses = 0;
      let advLate = 0;
      let busy = 0;
      if (t >= 0 && this.advAlive > 0) {
        const next = p + 1 < times.length ? times[p + 1] : cfg.horizon;
        const attEnd = cfg.tAtt === 'next' ? next - t : cfg.tAtt;
        order.length = 0;
        for (let k = 0; k < S; k++) {
          const s = cfg.honest + k;
          xs[k] = adv.exp(); // drawn for every slot: common random numbers across strategies
          if (!this.alive[s]) continue;
          const v = cfg.tSkew > 0 ? skew.uniform() * cfg.tSkew : 0;
          const cap = cfg.committee > 0 && drawCaptured();
          captured[k] = cap ? 1 : 0;
          if (cap) capturedCount++;
          checked++;
          const inWindow = v + cfg.window - cfg.advLatency;
          win[k] = inWindow;
          dl[k] = cap ? Math.max(inWindow, attEnd - cfg.advLatency) : inWindow;
          order.push(k);
        }
        this.prioritise(order, orderRng);
        if (cfg.tSkew > 0) {
          for (let j = 0; j < order.length; j++) pri[order[j]] = j;
          order.sort((a, b) => dl[a] - dl[b] || pri[a] - pri[b]);
        } else if (cfg.committee > 0) {
          // two deadline classes: in-window tokens first, late tokens of captured committees after them
          const early = order.filter((k) => dl[k] <= win[k]);
          const late = order.filter((k) => dl[k] > win[k]);
          order.length = 0;
          for (const k of early) order.push(k);
          for (const k of late) order.push(k);
        }
        server.start();
        const passed: number[] = [];
        for (const k of order) {
          this.advChecks++;
          const ok = server.serve(dl[k], xs[k]);
          const s = cfg.honest + k;
          if (ok) {
            passed.push(s);
            advPasses++;
            if (captured[k] && server.finish > win[k] + 1e-12) advLate++;
          } else this.miss(t, s);
        }
        for (const s of passed) {
          this.streak[s] = 0;
          this.addPass(t, s);
        }
        this.advPassesTotal += advPasses;
        if (cfg.strategy === 'rotate') this.rotateOffset = (this.rotateOffset + advPasses) % S;
        busy = server.busy;
      }
      if (t >= 0) pulses.push(this.record(t, { advPasses, advLate, honestPasses, honestRejectedByCommittee: honestRejected, capturedCommittees: capturedCount, checked, expectedCaptures: checked * qCap, pAdv, advBusy: busy }));
    }
    return this.result(pulses);
  }

  private runIndependent(): ScopeResult {
    const { cfg } = this;
    const root = new Rng(cfg.seed);
    const sch = root.fork(1);
    const hon = root.fork(2);
    const server = new PoolServer({
      channels: cfg.devices * cfg.speed, // fluid unit channels; independent checks rarely coincide
      window: cfg.window - cfg.advLatency,
      t1: this.t1,
      sigma: cfg.sigma,
      jStar: cfg.jStar,
      policy: cfg.strategy === 'grey' ? 'grey' : 'edf',
      rng: root.fork(3),
      identities: cfg.sybils,
    });
    const pulses: PulseRecord[] = [];
    let tH = -cfg.tMat + sch.exp(cfg.honest * cfg.lambda);
    let tS = cfg.sybils > 0 ? sch.exp(cfg.sybils * cfg.lambda) : BIG;
    let tSample = 0;
    let advPasses = 0;
    let honestPasses = 0;
    let lastBusy = 0;
    const onAdv = (outs: { identity: number; ok: boolean; evicted: boolean; time: number }[]): void => {
      for (const o of outs) {
        const s = cfg.honest + o.identity;
        if (!this.alive[s]) continue;
        if (o.ok) {
          this.streak[s] = 0;
          this.addPass(o.time, s);
          advPasses++;
          this.advPassesTotal++;
        } else if (o.evicted) {
          this.evict(o.time, s);
          server.resetIdentity(o.identity);
        }
      }
    };
    while (true) {
      const t = Math.min(tH, tS, tSample);
      if (t >= cfg.horizon) break;
      if (t >= 0) onAdv(server.advanceTo(t));
      this.expire(t);
      if (t === tSample) {
        if (t >= 0) this.rejoin(t);
        pulses.push(this.record(t, { advPasses, advLate: 0, honestPasses, honestRejectedByCommittee: 0, capturedCommittees: 0, checked: 0, expectedCaptures: 0, pAdv: this.weightShare(), advBusy: server.busyChannelSeconds - lastBusy }));
        lastBusy = server.busyChannelSeconds;
        advPasses = 0;
        honestPasses = 0;
        tSample += cfg.sampleEvery;
      } else if (t === tH) {
        const i = hon.int(cfg.honest);
        const r = this.honestResponse(hon);
        this.honestChecks++;
        if (r <= cfg.window) {
          this.streak[i] = 0;
          this.addPass(t, i);
          honestPasses++;
        } else {
          this.honestMisses++;
          this.miss(t, i);
        }
        tH = t + hon.exp(cfg.honest * cfg.lambda);
      } else {
        const k = sch.int(cfg.sybils);
        const s = cfg.honest + k;
        if (this.alive[s] === 0 && this.rejoinAt[s] <= t) this.revive(s);
        if (this.alive[s]) {
          this.advChecks++;
          server.submit(k);
        }
        tS = t + sch.exp(cfg.sybils * cfg.lambda);
      }
    }
    onAdv(server.advanceTo(cfg.horizon));
    return this.result(pulses);
  }

  private result(pulses: PulseRecord[]): ScopeResult {
    return {
      cfg: this.cfg,
      t1: this.t1,
      pulses,
      sybilEvictions: this.sybilEvictions,
      honestEvictions: this.honestEvictions,
      honestChecks: this.honestChecks,
      honestMisses: this.honestMisses,
      advChecks: this.advChecks,
      advPassesTotal: this.advPassesTotal,
      ...(this.cfg.churn ? { churn: { ...this.churnStats } } : {}),
    };
  }
}

// Steady-state summary: records at t ≥ from (default: one quota window after the attack starts).
export const summarize = (r: ScopeResult, from = r.cfg.tMat) => {
  const ps = r.pulses.filter((p) => p.time >= from);
  const n = Math.max(1, ps.length);
  const mean = (f: (p: PulseRecord) => number): number => ps.reduce((a, p) => a + f(p), 0) / n;
  const max = (f: (p: PulseRecord) => number): number => ps.reduce((a, p) => Math.max(a, f(p)), 0);
  return {
    records: ps.length,
    influenceMean: mean((p) => p.influence),
    influenceMax: max((p) => p.influence),
    presenceMean: mean((p) => p.presence),
    votersMean: mean((p) => p.voters),
    advPassesPerRecord: mean((p) => p.advPasses),
    advLatePerRecord: mean((p) => p.advLate),
    honestPassesPerRecord: mean((p) => p.honestPasses),
    capturedPerRecord: mean((p) => p.capturedCommittees),
    honestRejectedPerRecord: mean((p) => p.honestRejectedByCommittee),
    advAliveMean: mean((p) => p.advAlive),
    quotaAdvMean: mean((p) => p.quotaAdv),
    quotaHonestMean: mean((p) => p.quotaHonest),
    pAdvMean: mean((p) => p.pAdv),
    honestMissRate: r.honestChecks ? r.honestMisses / r.honestChecks : 0,
    honestEvictions: r.honestEvictions,
    sybilEvictions: r.sybilEvictions,
  };
};
