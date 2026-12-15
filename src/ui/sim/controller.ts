// Simulation controller of the visual stand.
//
// Determinism: the model always advances on a fixed grid of STEP model seconds, whatever the frame
// rate, the speed or a pause, so the same scenario and seed give the same trajectory at every grid
// point. Seeking rebuilds the model from the seed and fast-forwards on the same grid.

import { Network, defaultNetConfig, type Method, type NetConfig } from '../../network.ts';
import { SharedNetwork, type SharedNetConfig } from '../../shared/network-shared.ts';
export type { SharedSample, PulseInfo, CommitteeDraw } from '../../shared/network-shared.ts';
import type { Policy } from '../../pool.ts';
import { CAL, REF, t1 } from '../../params.ts';
import { Observer, type Fx } from './instrument.ts';
import { buildOverlay, greedyRoute, type Overlay } from '../topology/overlay.ts';
import { Hierarchy } from '../topology/hierarchy.ts';

export const STEP = 1; // model seconds per grid step
// Inside a pulse window, when slowing down is on, the speed is capped at max(PULSE_SPEED, speed / PULSE_SLOWDOWN):
// at ×500 the window of about 21 s lasts about 5 s of real time, at ×5000 about half a second.
export const PULSE_SPEED = 4;
export const PULSE_SLOWDOWN = 125;

/** Defence method of the scenario: the methods of network.ts or the shared check (src/shared/network-shared.ts). */
export type UiMethod = Method | 'shared';

/** The model behind the picture: either network.ts or the shared-check network; both expose the same picture data. */
export type Net = Network | SharedNetwork;
export type AnyNetConfig = NetConfig | SharedNetConfig;

export const isShared = (n: Net): n is SharedNetwork => n instanceof SharedNetwork;

export interface Scenario {
  method: UiMethod;
  policy: Policy;
  honest: number;
  sybils: number; // A
  eclipse: number;
  channels: number; // M
  tRegenHours: number;
  horizonHours: number;
  seed: number;
  m: number;
  lambdaPerHour: number;
  sigma: number;
  useIntervalSeconds: number;
  lookupIntervalSeconds: number;
  committee: number; // shared check: verifier committee size c (0: the verifier's own verdict)
}

export const DEFAULT_SCENARIO: Scenario = {
  method: 'rtct',
  policy: 'edf',
  honest: 400,
  sybils: 400,
  eclipse: 16,
  channels: 1,
  tRegenHours: 24,
  horizonHours: 12,
  seed: 20261206,
  m: REF.m,
  lambdaPerHour: REF.lambda * 3600,
  sigma: REF.sigma,
  useIntervalSeconds: 600,
  lookupIntervalSeconds: 60,
  committee: 0,
};

/** Quota window t_mat of the shared check (scopeBase of the official shared runs). */
export const T_MAT = 24 * 3600;

export const toNetConfig = (s: Scenario, sampleEvery = 60): AnyNetConfig => {
  if (s.method === 'shared') {
    const { mEntry: _mEntry, method: _method, ...base } = defaultNetConfig('rtct', s.seed);
    return {
      ...base,
      method: 'shared',
      honest: s.honest,
      sybils: s.sybils,
      eclipseSybils: s.eclipse,
      channels: s.channels,
      policy: s.policy,
      tRegen: s.tRegenHours * 3600,
      horizon: s.horizonHours * 3600,
      m: s.m,
      lambda: s.lambdaPerHour / 3600,
      sigma: s.sigma,
      useInterval: s.useIntervalSeconds,
      lookupInterval: s.lookupIntervalSeconds,
      sampleEvery,
      tMat: T_MAT,
      committee: s.committee,
      migrate: true,
    };
  }
  return toIndependentConfig(s, sampleEvery);
};

const toIndependentConfig = (s: Scenario & { method: UiMethod }, sampleEvery: number): NetConfig => ({
  ...defaultNetConfig(s.method as Method, s.seed),
  honest: s.honest,
  sybils: s.sybils,
  eclipseSybils: s.eclipse,
  channels: s.channels,
  policy: s.policy,
  tRegen: s.tRegenHours * 3600,
  horizon: s.horizonHours * 3600,
  m: s.m,
  lambda: s.lambdaPerHour / 3600,
  sigma: s.sigma,
  useInterval: s.useIntervalSeconds,
  lookupInterval: s.lookupIntervalSeconds,
  sampleEvery,
});

export const fnv1a = (s: string): string => {
  let h = 0x811c9dc5;
  for (let i = 0; i < s.length; i++) h = Math.imul(h ^ s.charCodeAt(i), 0x01000193) >>> 0;
  return h.toString(16).padStart(8, '0');
};

export class Histogram {
  readonly counts: Float64Array;
  readonly lo: number;
  readonly hi: number;
  readonly bins: number;
  total = 0;
  constructor(lo: number, hi: number, bins: number) {
    this.lo = lo;
    this.hi = hi;
    this.bins = bins;
    this.counts = new Float64Array(bins);
  }
  add(x: number): void {
    if (!Number.isFinite(x)) return;
    const i = Math.min(this.bins - 1, Math.max(0, Math.floor(((x - this.lo) / (this.hi - this.lo)) * this.bins)));
    this.counts[i]++;
    this.total++;
  }
  rows(): { x0: number; x1: number; n: number }[] {
    const w = (this.hi - this.lo) / this.bins;
    return Array.from(this.counts, (n, i) => ({ x0: this.lo + i * w, x1: this.lo + (i + 1) * w, n }));
  }
}

export interface Stats {
  residentChecks: number;
  eventChecks: number;
  victimEventChecks: number;
  honestOk: number;
  honestMiss: number;
  sybilOk: number;
  sybilMiss: number;
  sybilEvictions: number;
  honestEvictions: number;
  joins: number;
  rtHonest: Histogram;
  rtSybil: Histogram;
  wait: Histogram; // intervals between resident checks of one identity
  lookups: { hijacked: number; honest: number; waiting: number; blocked: number };
}

export interface TimedFx {
  fx: Fx;
  real: number; // performance.now() at which the effect is considered to have happened
}

/** Per-node history for the inspector (last checks and verdicts). */
export interface NodeHistory {
  t: number;
  kind: 'check' | 'ok' | 'miss' | 'evict' | 'join';
  isEvent?: boolean;
  rt?: number;
}

type Listener = () => void;

export class Controller {
  scenario: Scenario = { ...DEFAULT_SCENARIO };
  cfg!: AnyNetConfig;
  net!: Net;
  obs!: Observer;
  stats!: Stats;
  fingerprint = '';
  playing = false;
  /** Model seconds per real second. */
  speed = 500;
  /** Shared check: run the response window of every pulse at no more than PULSE_SPEED model s per real s. */
  slowPulse = true;
  version = 0;
  readonly fx: TimedFx[] = [];
  readonly history = new Map<number, NodeHistory[]>();
  readonly evictedAt = new Map<number, number>();
  selected: number | null = null;
  private acc = 0;
  private gridT = 0;
  private lastResident = new Map<number, number>();
  private listeners = new Set<Listener>();
  private lastNotify = 0;
  private suppressFx = false;
  private buildId = 0;
  private overlayKey = '';
  private overlayCache: Overlay | null = null;
  private overlayAt = 0;
  private hierKey = '';
  private hierCache: Hierarchy | null = null;

  constructor() {
    this.load(this.scenario);
  }

  subscribe = (l: Listener): (() => void) => {
    this.listeners.add(l);
    return () => this.listeners.delete(l);
  };

  getVersion = (): number => this.version;

  notify(force = false): void {
    const now = performance.now();
    if (!force && now - this.lastNotify < 120) return;
    this.lastNotify = now;
    this.version++;
    for (const l of this.listeners) l();
  }

  get window(): number {
    return this.net.windowSeconds;
  }

  get tValid(): number {
    return this.net.tValidSeconds;
  }

  load(s: Scenario): void {
    this.scenario = { ...s };
    this.cfg = toNetConfig(this.scenario);
    this.fingerprint = fnv1a(JSON.stringify(this.cfg));
    this.build();
    this.notify(true);
  }

  private build(): void {
    this.buildId++;
    this.net = this.cfg.method === 'shared' ? new SharedNetwork(this.cfg as SharedNetConfig) : new Network(this.cfg as NetConfig);
    // group hierarchy of the picture: from the initial identifiers and links, once per scenario
    if (!this.hierCache || this.hierKey !== this.fingerprint) {
      this.hierCache = new Hierarchy(
        this.net.nodes.map((n) => n.id >>> 0),
        buildOverlay(this.net.nodes),
      );
      this.hierKey = this.fingerprint;
    }
    const w = this.net.windowSeconds;
    const lambda = this.cfg.lambda;
    this.stats = {
      residentChecks: 0,
      eventChecks: 0,
      victimEventChecks: 0,
      honestOk: 0,
      honestMiss: 0,
      sybilOk: 0,
      sybilMiss: 0,
      sybilEvictions: 0,
      honestEvictions: 0,
      joins: 0,
      rtHonest: new Histogram(0, w * 1.05, 42),
      rtSybil: new Histogram(0, w * 1.05, 42),
      wait: new Histogram(0, 5 / lambda, 40),
      lookups: { hijacked: 0, honest: 0, waiting: 0, blocked: 0 },
    };
    this.fx.length = 0;
    this.history.clear();
    this.evictedAt.clear();
    this.lastResident.clear();
    this.acc = 0;
    this.gridT = 0;
    this.obs = new Observer(this.net, (fx) => this.onFx(fx));
    this.net.runUntil(0); // grid point 0: initial sample
  }

  private pushHistory(node: number, h: NodeHistory): void {
    let list = this.history.get(node);
    if (!list) this.history.set(node, (list = []));
    list.push(h);
    if (list.length > 40) list.splice(0, list.length - 40);
  }

  private onFx(fx: Fx): void {
    const s = this.stats;
    switch (fx.k) {
      case 'check':
        if (fx.isEvent) {
          s.eventChecks++;
          if (fx.byVictim) s.victimEventChecks++;
        } else {
          s.residentChecks++;
          const last = this.lastResident.get(fx.node);
          if (last !== undefined) s.wait.add(fx.t - last);
          this.lastResident.set(fx.node, fx.t);
        }
        this.pushHistory(fx.node, { t: fx.t, kind: 'check', isEvent: fx.isEvent });
        break;
      case 'verdict': {
        const sybil = this.net.nodes[fx.node].sybil;
        if (sybil) {
          if (fx.ok) s.sybilOk++;
          else s.sybilMiss++;
          if (fx.ok && !fx.late) s.rtSybil.add(fx.rt); // late tokens of captured committees are not response times
        } else {
          if (fx.ok) s.honestOk++;
          else s.honestMiss++;
          s.rtHonest.add(fx.rt);
        }
        this.pushHistory(fx.node, { t: fx.t, kind: fx.ok ? 'ok' : 'miss', isEvent: fx.isEvent, rt: fx.rt });
        break;
      }
      case 'evict':
        if (fx.sybil) {
          s.sybilEvictions++;
          this.evictedAt.set(fx.node, fx.t);
          this.lastResident.delete(fx.node);
        } else s.honestEvictions++;
        this.pushHistory(fx.node, { t: fx.t, kind: 'evict' });
        break;
      case 'join':
        s.joins++;
        this.evictedAt.delete(fx.node);
        this.pushHistory(fx.node, { t: fx.t, kind: 'join' });
        break;
      case 'lookup':
        s.lookups[fx.outcome]++;
        break;
    }
    if (!this.suppressFx) {
      const real = performance.now() - ((this.net.now - fx.t) / Math.max(1e-9, this.speed)) * 1000;
      this.fx.push({ fx, real });
    }
  }

  /** Advance by a real-time interval at the current speed, on the fixed model grid. */
  tick(dtReal: number): void {
    if (!this.playing || this.net.done) return;
    this.acc += dtReal * this.effectiveSpeed;
    const steps = Math.min(Math.floor(this.acc / STEP), 30000);
    this.acc -= steps * STEP;
    for (let i = 0; i < steps && !this.net.done; i++) {
      this.gridT += STEP;
      this.net.runUntil(this.gridT);
    }
    if (this.net.done) {
      this.playing = false;
      this.notify(true);
    } else this.notify();
    this.pruneFx();
  }

  /** Inside the response window of a pulse (shared check), when slowing down is on, the speed is capped. */
  get inPulseWindow(): boolean {
    const net = this.net;
    if (!isShared(net)) return false;
    const p = net.lastPulse;
    return p !== null && net.now - p.time < net.windowSeconds;
  }

  get effectiveSpeed(): number {
    return this.slowPulse && this.inPulseWindow ? Math.min(this.speed, Math.max(PULSE_SPEED, this.speed / PULSE_SLOWDOWN)) : this.speed;
  }

  setSlowPulse(v: boolean): void {
    this.slowPulse = v;
    this.notify(true);
  }

  /** Advance by a fixed number of model seconds (rounded to the grid). */
  stepBy(seconds: number): void {
    const n = Math.max(1, Math.round(seconds / STEP));
    for (let i = 0; i < n && !this.net.done; i++) {
      this.gridT += STEP;
      this.net.runUntil(this.gridT);
    }
    this.notify(true);
  }

  /** Rebuild from the seed and fast-forward to model time t (grid-aligned). */
  seek(t: number): void {
    const target = Math.max(0, Math.min(this.cfg.horizon, Math.round(t / STEP) * STEP));
    if (target < this.gridT) this.build();
    this.suppressFx = true;
    while (this.gridT < target) {
      this.gridT += STEP;
      this.net.runUntil(this.gridT);
    }
    this.suppressFx = false;
    this.fx.length = 0;
    this.notify(true);
  }

  setPlaying(p: boolean): void {
    if (p && this.net.done) this.seek(0);
    this.playing = p;
    this.notify(true);
  }

  setSpeed(v: number): void {
    this.speed = v;
    this.notify(true);
  }

  select(node: number | null): void {
    this.selected = node;
    this.notify(true);
  }

  private pruneFx(): void {
    const cutoff = performance.now() - 4000;
    let i = 0;
    while (i < this.fx.length && this.fx[i].real < cutoff) i++;
    if (i) this.fx.splice(0, i);
    if (this.fx.length > 6000) this.fx.splice(0, this.fx.length - 6000);
  }

  /** Live cost of the adversary so far, by the calibration prices (base, 6.2). */
  adversaryCost(gamma = 1) {
    const net = this.net;
    const busy = isShared(net) ? net.busyChannelSeconds : this.obs.server ? this.obs.server.busyChannelSeconds : 0;
    const busyH = busy / 3600;
    const rentedH = isShared(net) || this.obs.server ? (this.cfg.channels * net.now) / 3600 : 0;
    const rent = (rentedH * 3600 * CAL.pC) / gamma;
    const energy = this.stats.sybilOk * 2 ** this.cfg.m * CAL.eOpCpu * CAL.pE;
    return { busyH, rentedH, rent, energy };
  }

  /**
   * Overlay links of all live nodes (k-bucket rule), rebuilt when membership changes; while the model
   * runs, at most four times a second (the links are illustrative and not used by the model).
   */
  get overlay(): Overlay {
    const key = `${this.buildId}:${this.stats.sybilEvictions}:${this.stats.joins}`;
    const now = performance.now();
    const stale = key !== this.overlayKey;
    const sameBuild = this.overlayKey.split(':')[0] === String(this.buildId);
    if (!this.overlayCache || (stale && (!this.playing || !sameBuild || now - this.overlayAt > 250))) {
      this.overlayCache = buildOverlay(this.net.nodes);
      this.overlayKey = key;
      this.overlayAt = now;
    }
    return this.overlayCache;
  }

  /** Group hierarchy and layout of the topology picture (fixed per scenario). */
  get hierarchy(): Hierarchy {
    return this.hierCache!;
  }

  /** Greedy lookup path from a node towards the victim's identifier over the overlay links. */
  routeToVictim(from: number): number[] {
    return greedyRoute(this.net.nodes, this.overlay, from, this.net.nodes[this.net.victim].id);
  }

  get t1(): number {
    return t1(this.cfg.m);
  }
}

export const controller = new Controller();
