// Challenge schedules. A schedule is the merged stream of challenge issue times over k identities,
// sorted by time, with the identity index of each challenge.

import type { Rng } from './rng.ts';

export type ScheduleKind = 'random' | 'periodic' | 'periodic-sync';

export interface Arrivals {
  time: Float64Array;
  identity: Int32Array;
  count: number;
}

// random: k independent Poisson streams of rate lambda (no after-effect, (2.2)); merged rate k*lambda
//   with identity chosen uniformly, which is the same process.
// periodic: period 1/lambda, phases staggered evenly over the period (strongest periodic baseline).
// periodic-sync: period 1/lambda, all identities in phase (weak baseline, negative control only).
export const generateArrivals = (
  kind: ScheduleKind,
  k: number,
  lambda: number,
  horizon: number,
  rng: Rng,
): Arrivals => {
  const expected = Math.ceil(k * lambda * horizon * 1.1 + 10 * Math.sqrt(k * lambda * horizon) + 16);
  let time = new Float64Array(expected);
  let identity = new Int32Array(expected);
  let n = 0;
  const push = (t: number, id: number): void => {
    if (n === time.length) {
      const t2 = new Float64Array(time.length * 2);
      t2.set(time);
      time = t2;
      const i2 = new Int32Array(identity.length * 2);
      i2.set(identity);
      identity = i2;
    }
    time[n] = t;
    identity[n] = id;
    n++;
  };
  if (kind === 'random') {
    const rate = k * lambda;
    let t = rng.exp(rate);
    while (t < horizon) {
      push(t, rng.int(k));
      t += rng.exp(rate);
    }
  } else if (kind === 'periodic') {
    const step = 1 / (k * lambda);
    const phase = rng.uniform() * step;
    for (let i = 0; ; i++) {
      const t = phase + i * step;
      if (t >= horizon) break;
      push(t, i % k);
    }
  } else {
    const period = 1 / lambda;
    const phase = rng.uniform() * period;
    for (let r = 0; ; r++) {
      const t = phase + r * period;
      if (t >= horizon) break;
      for (let id = 0; id < k; id++) push(t, id);
    }
  }
  return { time: time.subarray(0, n), identity: identity.subarray(0, n), count: n };
};
