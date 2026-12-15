// Minimal adversary pool under shared checks: the smallest number of devices that meets a goal when
// every one of k identities is challenged at each beacon pulse (one pulse = one batch with a common
// deadline). Same goals as minpool.ts:
//   full     every identity answers like an honest node: miss rate <= target (EDF, fixed priority)
//   survive  identities are kept from eviction: evictions per identity per 20 h <= target; the adversary
//            answers identities closest to eviction first (the grey-zone rule for shared checks)
// Pulses come at rate λ, so 20 h = 20·λ·3600 pulses at the reference intensity.

import { Rng } from '../rng.ts';
import { PulseServer } from './pulse.ts';

export interface MinSharedInput {
  k: number;
  sigma: 0 | 1;
  window: number; // adversary's effective window (Δ − d0), s
  t1: number;
  speed: number; // device speed r
  migrate?: boolean; // σ = 1: sequential state may move between devices
  jStar: number;
  lambda: number;
  goal: 'full' | 'survive';
  target: number;
  pulses: number;
  seed: number;
}

export interface MinSharedResult {
  devices: number;
  unitChannels: number; // devices · speed
  missRate: number;
  evictionsPerIdentityPer20h: number;
  answeredPerPulse: number;
  probes: number;
}

const SURVIVE_BASE = 20 * 3600;

interface Probe {
  misses: number;
  evictions: number;
  answered: number;
}

export const runShared = (inp: MinSharedInput, devices: number): Probe => {
  const rng = new Rng(inp.seed);
  const server = new PulseServer(devices, inp.speed, inp.sigma, inp.t1, inp.migrate ?? false);
  const streak = new Int32Array(inp.k);
  // Shared checks have no stagger by design: every identity starts with a clean record.
  const order = new Int32Array(inp.k);
  for (let i = 0; i < inp.k; i++) order[i] = i;
  const xs = new Float64Array(inp.k);
  let misses = 0;
  let evictions = 0;
  let answered = 0;
  for (let p = 0; p < inp.pulses; p++) {
    for (let i = 0; i < inp.k; i++) xs[i] = rng.exp();
    if (inp.goal === 'survive') {
      // counting sort by streak, highest first (identities j*−1 misses deep come first), stable in index
      const buckets: number[][] = Array.from({ length: inp.jStar }, () => []);
      for (let i = 0; i < inp.k; i++) buckets[Math.min(inp.jStar - 1, streak[i])].push(i);
      let w = 0;
      for (let b = inp.jStar - 1; b >= 0; b--) for (const i of buckets[b]) order[w++] = i;
    }
    server.start();
    let blocked = false;
    for (let j = 0; j < inp.k; j++) {
      const i = order[j];
      const ok = !blocked && server.serve(inp.window, xs[i]);
      // all deadlines are equal: once one job fails for lack of time, every later one fails too (σ = 0),
      // and for σ = 1 no device can finish another job either
      if (!ok) blocked = true;
      if (ok) {
        streak[i] = 0;
        answered++;
      } else {
        misses++;
        streak[i]++;
        if (streak[i] >= inp.jStar) {
          evictions++;
          streak[i] = 0;
        }
      }
    }
  }
  return { misses, evictions, answered };
};

export const minShared = (inp: MinSharedInput): MinSharedResult => {
  const total = inp.k * inp.pulses;
  const hours = inp.pulses / (inp.lambda * 3600);
  const meets = (r: Probe): boolean =>
    inp.goal === 'full' ? r.misses / total <= inp.target : r.evictions / inp.k / ((hours * 3600) / SURVIVE_BASE) <= inp.target;
  const cache = new Map<number, Probe>();
  const at = (d: number): Probe => {
    let r = cache.get(d);
    if (!r) {
      r = runShared(inp, d);
      cache.set(d, r);
    }
    return r;
  };
  let hi = 1;
  while (!meets(at(hi))) hi *= 2;
  let lo = hi === 1 ? 0 : hi / 2;
  while (hi - lo > 1) {
    const mid = Math.floor((lo + hi) / 2);
    if (meets(at(mid))) hi = mid;
    else lo = mid;
  }
  const r = at(hi);
  return {
    devices: hi,
    unitChannels: hi * inp.speed,
    missRate: r.misses / total,
    evictionsPerIdentityPer20h: r.evictions / inp.k / ((hours * 3600) / SURVIVE_BASE),
    answeredPerPulse: r.answered / inp.pulses,
    probes: cache.size,
  };
};
