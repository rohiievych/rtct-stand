// Probability that an honest node misses a shared check under the stand's latency model:
// response time d0 + E + t1·(σ + (1 − σ)·X), E ~ Erlang(latencyShape, latencyScale) (q99 = d0q99 − d0),
// X ~ Exp(1). The window Δ_min of (2.10) is set from d0q99 and ε_max, so the realized miss rate ε(Δ_min)
// is below ε_max; this module gives ε(Δ) exactly and the window with a given miss rate.

import { CAL, t1 as t1Of, latencyScale } from '../params.ts';

const erlangSf = (x: number, shape: number): number => {
  if (x <= 0) return 1;
  let term = Math.exp(-x);
  let s = 0;
  for (let i = 0; i < shape; i++) {
    s += term;
    term *= x / (i + 1);
  }
  return s;
};

const erlangPdf = (x: number, shape: number): number => {
  if (x < 0) return 0;
  let f = Math.exp(-x);
  for (let i = 1; i < shape; i++) f *= x / i;
  return f;
};

/** ε(Δ): probability that an honest response arrives after the window Δ (σ ∈ {0, 1}, m bits). */
export const honestMissProb = (sigma: 0 | 1, delta: number, m: number): number => {
  const t = t1Of(m);
  const theta = latencyScale();
  const shape = CAL.latencyShape;
  const y = delta - CAL.d0;
  if (sigma === 1) return erlangSf((y - t) / theta, shape);
  // σ = 0: P(E + t·X > y) = P(E > y) + ∫_0^y f_E(e)·exp(−(y − e)/t) de, Simpson's rule on the latency scale
  if (y <= 0) return 1;
  const n = 20000;
  const h = y / n;
  let s = 0;
  for (let i = 0; i <= n; i++) {
    const e = i * h;
    const w = i === 0 || i === n ? 1 : i % 2 ? 4 : 2;
    s += w * (erlangPdf(e / theta, shape) / theta) * Math.exp(-(y - e) / t);
  }
  return erlangSf(y / theta, shape) + (s * h) / 3;
};

/** Smallest window Δ with ε(Δ) ≤ target (bisection, 1e-6 s). */
export const windowForMiss = (sigma: 0 | 1, target: number, m: number): number => {
  let lo = CAL.d0;
  let hi = CAL.d0 + 1;
  while (honestMissProb(sigma, hi, m) > target) hi *= 2;
  while (hi - lo > 1e-6) {
    const mid = (lo + hi) / 2;
    if (honestMissProb(sigma, mid, m) > target) lo = mid;
    else hi = mid;
  }
  return hi;
};
