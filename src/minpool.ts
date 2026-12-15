// Minimal pool: the smallest number of channels M that meets an adversary goal.
//   goal 'full'     every identity answers like an honest node: miss rate <= target
//                   (the "simultaneous power" of Result 1; peak-oriented)
//   goal 'survive'  identities are kept from eviction: evictions per identity per 20 h
//                   (20 resident periods at the reference intensity) <= target

import { generateArrivals, type ScheduleKind } from './schedule.ts';
import { runBatch, type Policy, type BatchResult } from './pool.ts';
import { Rng } from './rng.ts';

export type Goal = 'full' | 'survive';

const SURVIVE_BASE = 20 * 3600; // s, normalisation period of the eviction tolerance

export interface MinPoolInput {
  schedule: ScheduleKind;
  k: number;
  lambda: number;
  window: number;
  t1: number;
  sigma: number;
  jStar: number;
  policy: Policy;
  goal: Goal;
  target: number;
  horizon: number;
  seed: number;
}

export interface MinPoolResult {
  channels: number;
  meanBusy: number; // busy channel-seconds per second at that M
  missRate: number;
  evictionsPerIdentityPer20h: number;
  challenges: number;
  probes: number;
}

export const minPool = (inp: MinPoolInput): MinPoolResult => {
  const arrivals = generateArrivals(inp.schedule, inp.k, inp.lambda, inp.horizon, new Rng(inp.seed));
  const meets = (r: BatchResult): boolean =>
    inp.goal === 'full'
      ? r.misses / r.challenges <= inp.target
      : r.evictions / inp.k / (inp.horizon / SURVIVE_BASE) <= inp.target;
  const cache = new Map<number, BatchResult>();
  const at = (c: number): BatchResult => {
    let r = cache.get(c);
    if (!r) {
      r = runBatch(arrivals, {
        channels: c,
        window: inp.window,
        t1: inp.t1,
        sigma: inp.sigma,
        jStar: inp.jStar,
        policy: inp.policy,
        rng: new Rng((inp.seed ^ 0x5bd1e995) >>> 0), // common random numbers across M
        identities: inp.k,
      });
      cache.set(c, r);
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
    channels: hi,
    meanBusy: r.busyChannelSeconds / inp.horizon,
    missRate: r.misses / r.challenges,
    evictionsPerIdentityPer20h: r.evictions / inp.k / (inp.horizon / SURVIVE_BASE),
    challenges: r.challenges,
    probes: cache.size,
  };
};
