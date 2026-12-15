// Discrete-event model of an adversary that serves challenges of its identities on a pool of
// M identical service channels (unit = speed h1Min, the unit in which a_h is defined).
//
// Solve-time model, decomposition (2.5): a challenge needs a sequential phase of length
// sigma*t1 on exactly one channel, then a parallel phase of (1-sigma)*t1*X channel-seconds,
// X ~ Exp(1), which can be spread over any number of channels (fluid, unbounded P).
// X is drawn by the simulator and is never visible to the policy.
//
// Policies (best-response family, base 9.2):
//   'edf'   earliest deadline first: sequential phases get one channel each, all remaining
//           capacity goes to the earliest parallel phase; serves every challenge it can.
//   'grey'  answers only challenges of identities already j*-1 misses deep and drops the rest
//           at once: the cheapest way to avoid eviction under the j*-consecutive-misses rule.
// A challenge not answered within the window is a miss; j* consecutive misses evict the identity.
//
// The server is incremental (submit / advanceTo) so that the same code drives the batch
// experiments and the network model behind the visual stand.

import type { Rng } from './rng.ts';

export type Policy = 'edf' | 'grey';

export interface Outcome {
  time: number;
  identity: number;
  ok: boolean;
  isEvent: boolean;
  evicted: boolean; // this miss completed j* consecutive misses
}

export interface ServerConfig {
  channels: number;
  window: number; // adversary's effective response window, s
  t1: number;
  sigma: number;
  jStar: number;
  policy: Policy;
  rng: Rng; // draws X
  identities: number; // upper bound on identity index
}

const SEQ = 0;
const PAR = 1;

export class PoolServer {
  readonly cfg: ServerConfig;
  now = 0;
  busyChannelSeconds = 0;
  maxActive = 0;
  private streak: Int32Array;
  private cap = 256;
  private ident = new Int32Array(this.cap);
  private deadline = new Float64Array(this.cap);
  private phase = new Uint8Array(this.cap);
  private rem = new Float64Array(this.cap);
  private par = new Float64Array(this.cap);
  private ev = new Uint8Array(this.cap);
  private alloc = new Float64Array(this.cap);
  private size = 0;
  private out: Outcome[] = [];

  constructor(cfg: ServerConfig) {
    this.cfg = cfg;
    this.streak = new Int32Array(cfg.identities);
    // A grey-zone adversary staggers which of every j* challenges each identity answers,
    // so that the answered ones do not bunch up (matters for periodic schedules).
    if (cfg.policy === 'grey') for (let i = 0; i < cfg.identities; i++) this.streak[i] = i % cfg.jStar;
  }

  get active(): number {
    return this.size;
  }

  streakOf(id: number): number {
    return this.streak[id];
  }

  // Identity re-entered as a fresh identity in the same slot.
  resetIdentity(id: number): void {
    this.streak[id] = this.cfg.policy === 'grey' ? id % this.cfg.jStar : 0;
  }

  // Submit a challenge issued at the current time (call advanceTo(time) first).
  submit(identity: number, isEvent = false): void {
    const { cfg } = this;
    const x = cfg.rng.exp(); // drawn for every challenge, served or not: keeps streams aligned
    if (cfg.policy === 'grey' && this.streak[identity] < cfg.jStar - 1) {
      this.record(identity, false, isEvent);
      return;
    }
    if (this.size === this.cap) this.grow();
    const r = this.size++;
    this.ident[r] = identity;
    this.deadline[r] = this.now + cfg.window;
    this.par[r] = (1 - cfg.sigma) * cfg.t1 * x;
    this.ev[r] = isEvent ? 1 : 0;
    if (cfg.sigma > 0) {
      this.phase[r] = SEQ;
      this.rem[r] = cfg.sigma * cfg.t1;
    } else {
      this.phase[r] = PAR;
      this.rem[r] = this.par[r];
    }
    if (this.size > this.maxActive) this.maxActive = this.size;
  }

  // Run the server up to time t (inclusive) and return outcomes produced on the way.
  advanceTo(t: number): Outcome[] {
    while (true) {
      this.allocate();
      let tNext = t;
      for (let r = 0; r < this.size; r++) {
        if (this.deadline[r] < tNext) tNext = this.deadline[r];
        if (this.alloc[r] > 0) {
          const tc = this.phase[r] === SEQ ? this.now + this.rem[r] : this.now + this.rem[r] / this.alloc[r];
          if (tc < tNext) tNext = tc;
        }
      }
      const prev = this.now;
      this.now = tNext;
      this.progress(prev, tNext);
      this.settle();
      if (tNext >= t) break;
    }
    const o = this.out;
    this.out = [];
    return o;
  }

  // Drain everything that is still in service.
  drain(): Outcome[] {
    let latest = this.now;
    for (let r = 0; r < this.size; r++) latest = Math.max(latest, this.deadline[r]);
    return this.advanceTo(latest + 1e-9);
  }

  private record(id: number, ok: boolean, isEvent: boolean): void {
    let evicted = false;
    if (ok) this.streak[id] = 0;
    else {
      this.streak[id]++;
      if (this.streak[id] >= this.cfg.jStar) {
        evicted = true;
        this.streak[id] = 0;
      }
    }
    this.out.push({ time: this.now, identity: id, ok, isEvent, evicted });
  }

  private allocate(): void {
    const { cfg } = this;
    let free = cfg.channels;
    let w = 0;
    for (let r = 0; r < this.size; r++) {
      if (this.phase[r] === SEQ && this.now + this.rem[r] > this.deadline[r] + 1e-12) {
        this.record(this.ident[r], false, this.ev[r] === 1);
        continue;
      }
      if (w !== r) this.move(r, w);
      this.alloc[w] = 0;
      w++;
    }
    this.size = w;
    // jobs are kept in deadline order (all windows are equal), so a scan is EDF
    for (let r = 0; r < this.size && free > 0; r++) {
      if (this.phase[r] !== SEQ) continue;
      this.alloc[r] = 1;
      free -= 1;
    }
    if (free > 0) {
      for (let r = 0; r < this.size; r++) {
        if (this.phase[r] !== PAR) continue;
        this.alloc[r] = free;
        break;
      }
    }
  }

  private progress(prev: number, end: number): void {
    const dt = end - prev;
    for (let r = 0; r < this.size; r++) {
      const a = this.alloc[r];
      if (a <= 0) continue;
      // A phase whose completion time is not after the step end completes exactly; this avoids
      // zero-length steps caused by rounding of absolute times.
      const need = this.phase[r] === SEQ ? this.rem[r] : this.rem[r] / a;
      if (prev + need <= end) {
        this.busyChannelSeconds += this.phase[r] === SEQ ? this.rem[r] : this.rem[r];
        this.rem[r] = 0;
      } else if (this.phase[r] === SEQ) {
        this.rem[r] -= dt;
        this.busyChannelSeconds += dt;
      } else {
        this.rem[r] -= a * dt;
        this.busyChannelSeconds += a * dt;
      }
    }
  }

  private settle(): void {
    const eps = 1e-9 * this.cfg.t1;
    let w = 0;
    for (let r = 0; r < this.size; r++) {
      let keep = true;
      if (this.rem[r] <= eps) {
        if (this.phase[r] === SEQ && this.par[r] > eps) {
          this.phase[r] = PAR;
          this.rem[r] = this.par[r];
        } else {
          this.record(this.ident[r], true, this.ev[r] === 1);
          keep = false;
        }
      }
      if (keep && this.now >= this.deadline[r] - 1e-12) {
        this.record(this.ident[r], false, this.ev[r] === 1);
        keep = false;
      }
      if (keep) {
        if (w !== r) this.move(r, w);
        w++;
      }
    }
    this.size = w;
  }

  private move(from: number, to: number): void {
    this.ident[to] = this.ident[from];
    this.deadline[to] = this.deadline[from];
    this.phase[to] = this.phase[from];
    this.rem[to] = this.rem[from];
    this.par[to] = this.par[from];
    this.ev[to] = this.ev[from];
  }

  private grow(): void {
    this.cap *= 2;
    const g = <T extends Float64Array | Int32Array | Uint8Array>(a: T, C: new (n: number) => T): T => {
      const b = new C(this.cap);
      b.set(a);
      return b;
    };
    this.ident = g(this.ident, Int32Array);
    this.deadline = g(this.deadline, Float64Array);
    this.phase = g(this.phase, Uint8Array);
    this.rem = g(this.rem, Float64Array);
    this.par = g(this.par, Float64Array);
    this.ev = g(this.ev, Uint8Array);
    this.alloc = g(this.alloc, Float64Array);
  }
}

export interface BatchResult {
  challenges: number;
  misses: number;
  evictions: number;
  busyChannelSeconds: number;
  maxActive: number;
}

// Batch run over a fixed arrival stream.
export const runBatch = (
  arrivals: { time: Float64Array; identity: Int32Array; count: number },
  cfg: ServerConfig,
): BatchResult => {
  const s = new PoolServer(cfg);
  let misses = 0;
  let evictions = 0;
  const tally = (o: Outcome[]): void => {
    for (const x of o) {
      if (!x.ok) misses++;
      if (x.evicted) evictions++;
    }
  };
  for (let i = 0; i < arrivals.count; i++) {
    tally(s.advanceTo(arrivals.time[i]));
    s.submit(arrivals.identity[i]);
  }
  tally(s.drain());
  return { challenges: arrivals.count, misses, evictions, busyChannelSeconds: s.busyChannelSeconds, maxActive: s.maxActive };
};
