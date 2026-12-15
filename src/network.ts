// Network model behind the derivative-attack experiment and the visual stand.
//
// An overlay of honest nodes with 32-bit identifiers (XOR metric, as in Kademlia). A victim keeps a
// routing table of the B closest live nodes. The adversary holds A entry resources; each gives one
// Sybil identity. Part of the Sybils is placed next to the victim (eclipse), the rest at random.
// All Sybil challenges are served by one shared adversary pool of M channels (PoolServer).
//
// Defence methods compared:
//   none          open membership, no checks
//   pow-entry     one-time proof of work at entry (puzzle of mEntry bits), no later checks
//   periodic      periodic re-verification, phases staggered (SybilControl-style), rate lambda
//   rtct-resident RTCT resident stream only: Poisson checks of rate lambda
//   rtct          RTCT: resident stream + event checks on use, rate-limited by t_valid
// Honest nodes answer every check from the slowest admissible node: d0 + gamma tail + t1(m)[sigma+(1-sigma)X].

import { CAL, REF, t1, deltaMin, latencyScale, tValidMin } from './params.ts';
import { Rng } from './rng.ts';
import { EventQueue } from './heap.ts';
import { PoolServer, type Policy } from './pool.ts';

export type Method = 'none' | 'pow-entry' | 'periodic' | 'rtct-resident' | 'rtct';
export const METHODS: Method[] = ['none', 'pow-entry', 'periodic', 'rtct-resident', 'rtct'];

export interface NetConfig {
  method: Method;
  seed: number;
  honest: number;
  sybils: number; // A, entry pool of the adversary
  eclipseSybils: number; // of them placed next to the victim
  channels: number; // M, adversary pool
  policy: Policy;
  bucket: number; // B, victim routing table size
  m: number;
  sigma: number;
  lambda: number; // resident intensity per identity
  useInterval: number; // mean time between uses of any identity by the network, s
  lookupInterval: number; // mean time between victim lookups, s
  tRegen: number; // entry resource recovery after eviction, s
  mEntry: number; // pow-entry puzzle difficulty, bits
  horizon: number;
  sampleEvery: number; // time series step, s
}

export const defaultNetConfig = (method: Method, seed = 20261206): NetConfig => ({
  method,
  seed,
  honest: 400,
  sybils: 400,
  eclipseSybils: 16,
  channels: 1,
  policy: 'edf',
  bucket: 8,
  m: REF.m,
  sigma: REF.sigma,
  lambda: REF.lambda,
  useInterval: 600,
  lookupInterval: 60,
  tRegen: 24 * 3600,
  mEntry: 28,
  horizon: 12 * 3600,
  sampleEvery: 300,
});

export interface NodeState {
  id: number; // 32-bit identifier
  sybil: boolean;
  alive: boolean;
  lastOk: number; // time of the last on-time answer (event stream freshness), -inf if none
  pendingEvent: boolean; // an event check is in flight
  waitingLookups: number; // victim lookups deferred until the event check resolves
  honestStreak: number;
  evictions: number;
  resource: number; // adversary resource index (Sybils), -1 for honest
}

export interface Sample {
  time: number;
  aliveHonest: number;
  aliveSybil: number;
  victimSybilSlots: number;
  hijackedShare: number; // cumulative share of victim lookups answered by a Sybil
  sybilEvictions: number;
  honestEvictions: number;
  adversaryBusy: number; // cumulative busy channel-seconds
}

export interface NetEvent {
  time: number;
  kind: 'check' | 'ok' | 'miss' | 'evict' | 'join' | 'lookup';
  node: number;
}

type Ev =
  | { k: 'resident'; node: number }
  | { k: 'use'; node: number }
  | { k: 'lookup' }
  | { k: 'rejoin'; node: number }
  | { k: 'honestReply'; node: number; ok: boolean; isEvent: boolean }
  | { k: 'sample' };

const xorDist = (a: number, b: number): number => (a ^ b) >>> 0;

export class Network {
  readonly cfg: NetConfig;
  readonly nodes: NodeState[] = [];
  readonly victim = 0;
  readonly samples: Sample[] = [];
  readonly log: NetEvent[] = []; // recent events, for the visual stand
  now = 0;
  lookups = 0;
  hijacked = 0;
  blockedLookups = 0;
  sybilEvictions = 0;
  honestEvictions = 0;
  honestChecks = 0;
  honestMisses = 0;
  entryPuzzleChannelSeconds = 0;
  private q = new EventQueue<Ev>();
  private rng: Rng;
  private server: PoolServer | null;
  private window: number;
  private tValid: number;
  private latScale = latencyScale();
  private sybilByResource: number[] = [];

  constructor(cfg: NetConfig) {
    this.cfg = cfg;
    this.rng = new Rng(cfg.seed);
    this.window = deltaMin(cfg.m, cfg.sigma, cfg.lambda);
    this.tValid = tValidMin(cfg.m);
    const checks = cfg.method !== 'none' && cfg.method !== 'pow-entry';
    this.server = checks
      ? new PoolServer({
          channels: cfg.channels,
          window: this.window - CAL.d0,
          t1: t1(cfg.m),
          sigma: cfg.sigma,
          jStar: CAL.jStar,
          policy: cfg.policy,
          rng: this.rng.fork(99),
          identities: cfg.sybils,
        })
      : null;
    const idRng = this.rng.fork(1);
    const victimId = idRng.nextU32();
    for (let i = 0; i < cfg.honest; i++) {
      this.nodes.push({ id: i === 0 ? victimId : idRng.nextU32(), sybil: false, alive: true, lastOk: -Infinity, pendingEvent: false, waitingLookups: 0, honestStreak: 0, evictions: 0, resource: -1 });
    }
    for (let r = 0; r < cfg.sybils; r++) {
      this.sybilByResource.push(this.nodes.length);
      this.nodes.push({ id: this.sybilId(r, idRng), sybil: true, alive: true, lastOk: -Infinity, pendingEvent: false, waitingLookups: 0, honestStreak: 0, evictions: 0, resource: r });
    }
    if (cfg.method === 'pow-entry') this.entryPuzzleChannelSeconds += cfg.sybils * 2 ** cfg.mEntry / CAL.h1Min;
    // schedule
    const sch = this.rng.fork(2);
    for (let i = 0; i < this.nodes.length; i++) {
      if (cfg.method === 'periodic') this.q.push(sch.uniform() / cfg.lambda, { k: 'resident', node: i });
      else if (cfg.method === 'rtct' || cfg.method === 'rtct-resident') this.q.push(sch.exp(cfg.lambda), { k: 'resident', node: i });
      if (i !== this.victim) this.q.push(sch.exp(1 / cfg.useInterval), { k: 'use', node: i });
    }
    this.q.push(sch.exp(1 / cfg.lookupInterval), { k: 'lookup' });
    this.q.push(0, { k: 'sample' });
  }

  get windowSeconds(): number {
    return this.window;
  }

  get tValidSeconds(): number {
    return this.tValid;
  }

  // Eclipse Sybils get identifiers sharing a long prefix with the victim.
  private sybilId(r: number, rng: Rng): number {
    if (r < this.cfg.eclipseSybils) return (this.nodes[this.victim].id ^ (rng.nextU32() >>> 20)) >>> 0;
    return rng.nextU32();
  }

  // B closest live nodes to the victim (XOR metric).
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

  private note(kind: NetEvent['kind'], node: number): void {
    this.log.push({ time: this.now, kind, node });
    if (this.log.length > 4000) this.log.splice(0, this.log.length - 2000);
  }

  private honestResponse(): number {
    const { cfg } = this;
    return CAL.d0 + this.rng.erlang(CAL.latencyShape, this.latScale) + t1(cfg.m) * (cfg.sigma + (1 - cfg.sigma) * this.rng.exp());
  }

  private challenge(node: number, isEvent: boolean): void {
    const n = this.nodes[node];
    if (!n.alive) return;
    this.note('check', node);
    if (isEvent) n.pendingEvent = true;
    if (n.sybil) {
      this.server!.advanceTo(this.now).forEach((o) => this.onOutcome(o.identity, o.ok, o.evicted, o.isEvent));
      this.server!.submit(n.resource, isEvent);
    } else {
      this.honestChecks++;
      const r = this.honestResponse();
      const ok = r <= this.window;
      this.q.push(this.now + Math.min(r, this.window), { k: 'honestReply', node, ok, isEvent });
    }
  }

  private onOutcome(resource: number, ok: boolean, evicted: boolean, isEvent: boolean): void {
    const node = this.sybilByResource[resource];
    const n = this.nodes[node];
    if (isEvent) n.pendingEvent = false;
    if (isEvent) this.releaseLookups(n, ok);
    if (ok) {
      n.lastOk = this.now;
      this.note('ok', node);
    } else this.note('miss', node);
    if (evicted && n.alive) {
      n.alive = false;
      n.evictions++;
      this.sybilEvictions++;
      this.note('evict', node);
      this.q.push(this.now + this.cfg.tRegen, { k: 'rejoin', node });
    }
  }

  private releaseLookups(n: NodeState, ok: boolean): void {
    if (ok && n.sybil) this.hijacked += n.waitingLookups;
    if (!ok) this.blockedLookups += n.waitingLookups;
    n.waitingLookups = 0;
  }

  // Advance the model to time t.
  runUntil(t: number): void {
    const end = Math.min(t, this.cfg.horizon);
    while (this.q.peekTime() <= end) {
      const { time, value: e } = this.q.pop()!;
      if (this.server) this.server.advanceTo(time).forEach((o) => this.onOutcome(o.identity, o.ok, o.evicted, o.isEvent));
      this.now = time;
      this.handle(e);
    }
    if (this.server) this.server.advanceTo(end).forEach((o) => this.onOutcome(o.identity, o.ok, o.evicted, o.isEvent));
    this.now = end;
  }

  get done(): boolean {
    return this.now >= this.cfg.horizon;
  }

  private handle(e: Ev): void {
    const { cfg } = this;
    switch (e.k) {
      case 'resident': {
        this.challenge(e.node, false);
        const next = cfg.method === 'periodic' ? 1 / cfg.lambda : this.rng.exp(cfg.lambda);
        this.q.push(this.now + next, e);
        break;
      }
      case 'use': {
        // Event stream: a use is allowed only with a verdict fresher than t_valid; otherwise it triggers a check.
        const n = this.nodes[e.node];
        if (cfg.method === 'rtct' && n.alive && !n.pendingEvent && this.now - n.lastOk > this.tValid) this.challenge(e.node, true);
        this.q.push(this.now + this.rng.exp(1 / cfg.useInterval), e);
        break;
      }
      case 'lookup': {
        // Victim lookup goes to the closest live entry; it is hijacked if that entry is a Sybil whose use is allowed.
        const table = this.routingTable();
        if (table.length) {
          this.lookups++;
          const target = table[0];
          const n = this.nodes[target];
          const fresh = cfg.method !== 'rtct' || this.now - n.lastOk <= this.tValid;
          if (fresh) {
            if (n.sybil) this.hijacked++;
          } else {
            // stale verdict: the use waits for an event check and proceeds only if it is answered on time
            n.waitingLookups++;
            if (!n.pendingEvent) this.challenge(target, true);
          }
          this.note('lookup', target);
        }
        this.q.push(this.now + this.rng.exp(1 / cfg.lookupInterval), e);
        break;
      }
      case 'rejoin': {
        const n = this.nodes[e.node];
        n.alive = true;
        n.lastOk = -Infinity;
        n.pendingEvent = false;
        n.id = this.sybilId(n.resource, this.rng);
        this.server?.resetIdentity(n.resource);
        if (cfg.method === 'pow-entry') this.entryPuzzleChannelSeconds += 2 ** cfg.mEntry / CAL.h1Min;
        this.note('join', e.node);
        break;
      }
      case 'honestReply': {
        const n = this.nodes[e.node];
        if (e.isEvent) n.pendingEvent = false;
        if (e.isEvent) this.releaseLookups(n, e.ok);
        if (e.ok) {
          n.honestStreak = 0;
          n.lastOk = this.now;
        } else {
          this.honestMisses++;
          n.honestStreak++;
          if (n.honestStreak >= CAL.jStar) {
            n.honestStreak = 0;
            n.evictions++;
            this.honestEvictions++;
            this.note('evict', e.node); // honest node is false-evicted and rejoins at once (churn not modelled)
          }
        }
        break;
      }
      case 'sample': {
        let aliveHonest = 0;
        let aliveSybil = 0;
        for (const n of this.nodes) if (n.alive) n.sybil ? aliveSybil++ : aliveHonest++;
        const table = this.routingTable();
        this.samples.push({
          time: this.now,
          aliveHonest,
          aliveSybil,
          victimSybilSlots: table.filter((i) => this.nodes[i].sybil).length,
          hijackedShare: this.lookups ? this.hijacked / this.lookups : 0,
          sybilEvictions: this.sybilEvictions,
          honestEvictions: this.honestEvictions,
          adversaryBusy: this.server ? this.server.busyChannelSeconds : 0,
        });
        this.q.push(this.now + cfg.sampleEvery, e);
        break;
      }
    }
  }

  summary() {
    const s = this.samples;
    const avg = (f: (x: Sample) => number): number => s.reduce((a, x) => a + f(x), 0) / Math.max(1, s.length);
    return {
      method: this.cfg.method,
      channels: this.cfg.channels,
      sybilShareNetwork: avg((x) => x.aliveSybil / (x.aliveSybil + x.aliveHonest)),
      victimSybilSlots: avg((x) => x.victimSybilSlots) / this.cfg.bucket,
      hijackedLookupShare: this.lookups ? this.hijacked / this.lookups : 0,
      blockedLookupShare: this.lookups ? this.blockedLookups / this.lookups : 0,
      sybilEvictions: this.sybilEvictions,
      honestFalseEvictions: this.honestEvictions,
      honestMissRate: this.honestChecks ? this.honestMisses / this.honestChecks : 0,
      // honest load: checks per honest node per second times mean solve time on the slowest node
      honestLoad: (this.honestChecks / this.cfg.honest / this.now) * t1(this.cfg.m),
      honestCheckRatePerHour: (this.honestChecks / this.cfg.honest / this.now) * 3600,
      adversaryChannelHours: (this.cfg.method === 'none' || this.cfg.method === 'pow-entry' ? 0 : this.cfg.channels * this.cfg.horizon) / 3600,
      adversaryBusyChannelHours: (this.server ? this.server.busyChannelSeconds : 0) / 3600,
      entryPuzzleChannelHours: this.entryPuzzleChannelSeconds / 3600,
    };
  }
}
