// Single source of truth for calibration constants and closed-form expressions.
// Names follow the glossary (Глосарій позначень 1.0); see docs/notation.md for the map.
// Values: Науково-теоретична основа 4.1, table 9.1, with author decisions of 2026-08-01
// (h1Min is the only speed used in t1, deltaMin, aH, kCrit; reference m* = 22 bits).

export const SECONDS_PER_HOUR = 3600;
export const SECONDS_PER_DAY = 86400;
export const SECONDS_PER_YEAR = 365 * SECONDS_PER_DAY;

export interface Calibration {
  h1: number; // typical node speed, ops/s (reference only, not used in formulas below)
  h1Min: number; // slowest admissible node speed, ops/s
  eOpCpu: number; // energy per op, general-purpose CPU, J/op
  eOpAsic: number; // energy per op, ASIC, J/op
  pE: number; // energy price, USD/J
  pC: number; // rent of one service channel, USD/(channel*s)
  d0: number; // deterministic network latency, s
  d0q99: number; // network latency quantile 0.99, s
  latencyShape: number; // gamma tail shape (local parameter, ПРИПУЩЕНО)
  rhoMax: number; // max load share of an honest node
  delta: number; // false-ban budget per node per lifetime L
  lifetime: number; // L, s
  jStar: number; // consecutive misses until eviction
  deltaCap: number; // response-time policy cap, s
}

export const CAL: Calibration = {
  h1: 1e7,
  h1Min: 1e6,
  eOpCpu: 1.5e-6,
  eOpAsic: 2e-11,
  pE: 1.4e-8,
  pC: 2.8e-6,
  d0: 0.1,
  d0q99: 2,
  latencyShape: 2,
  rhoMax: 0.05,
  delta: 0.01,
  lifetime: SECONDS_PER_YEAR,
  jStar: 3,
  deltaCap: 40,
};

// Reference design point (section 9.6 of the base after decision 2).
export const REF = {
  m: 22,
  lambda: 1 / SECONDS_PER_HOUR,
  sigma: 0,
} as const;

// t1(m) = 2^m / h1Min  (2.5)
export const t1 = (m: number, cal: Calibration = CAL): number => 2 ** m / cal.h1Min;

// eps_max = (delta / (lambda L))^(1/j*)  (2.11)
export const epsMax = (lambda: number, cal: Calibration = CAL): number =>
  (cal.delta / (lambda * cal.lifetime)) ** (1 / cal.jStar);

// Delta_min(m, sigma) = d0^(q) + t1(m) [sigma + (1 - sigma) ln(1/eps_max)]  (2.10)
export const deltaMin = (m: number, sigma: number, lambda: number, cal: Calibration = CAL): number =>
  cal.d0q99 + t1(m, cal) * (sigma + (1 - sigma) * Math.log(1 / epsMax(lambda, cal)));

// p_fp under deterministic latency at its q99 quantile  (2.13), sigma = 0
export const pFpBound = (delta: number, m: number, cal: Calibration = CAL): number =>
  Math.exp(-(delta - cal.d0q99) / t1(m, cal));

// a_h = lambda * E[t_solve(m, 1, sigma)] = lambda * t1(m)  (3.10); E[X] = 1
export const aH = (m: number, lambda: number, cal: Calibration = CAL): number => lambda * t1(m, cal);

// k_crit = 1 / a_h  (3.9)
export const kCrit = (m: number, lambda: number, cal: Calibration = CAL): number => 1 / aH(m, lambda, cal);

// Square-root staffing  (3.8): M ≈ a + z_beta sqrt(a)
export const sqrtStaffing = (a: number, zBeta: number): number => a + zBeta * Math.sqrt(a);

// t_evict = j* / lambda  (3.12)
export const tEvict = (lambda: number, cal: Calibration = CAL): number => cal.jStar / lambda;

// k_sust = A t_evict / (t_evict + t_regen)  (3.13)
export const kSust = (pool: number, tEv: number, tRegen: number): number => (pool * tEv) / (tEv + tRegen);

// P_min(m, Delta, sigma) = (1 - sigma) t1 / (Delta - sigma t1)  (3.2)
export const pMin = (m: number, delta: number, sigma: number, cal: Calibration = CAL): number => {
  const t = t1(m, cal);
  if (delta <= sigma * t) return Number.POSITIVE_INFINITY;
  return ((1 - sigma) * t) / (delta - sigma * t);
};

// phi(m, Delta, sigma) = 2^m e_op p_E + P_min Delta p_C / gamma  (3.3), wholesale discount gamma
export const phi = (m: number, delta: number, sigma: number, gamma = 1, cal: Calibration = CAL): number =>
  2 ** m * cal.eOpCpu * cal.pE + (pMin(m, delta, sigma, cal) * delta * cal.pC) / gamma;

// M_burst / M_res = 1 / (lambda t_valid)  (2.4); t_valid lower bound: t_solve / t_valid <= rho_max
export const tValidMin = (m: number, cal: Calibration = CAL): number => t1(m, cal) / cal.rhoMax;

// Probability of detection (>= j* checks) within horizon T for Poisson checks of rate lambda.
export const detectionProbability = (lambda: number, horizon: number, jStar: number): number => {
  const mean = lambda * horizon;
  let term = Math.exp(-mean);
  let cdf = 0;
  for (let i = 0; i < jStar; i++) {
    cdf += term;
    term *= mean / (i + 1);
  }
  return 1 - cdf;
};

// Continuous difficulty at which Delta_min equals the response-time cap.
export const mBoundary = (sigma: number, lambda: number, cal: Calibration = CAL): number => {
  const factor = sigma + (1 - sigma) * Math.log(1 / epsMax(lambda, cal));
  return Math.log2(((cal.deltaCap - cal.d0q99) * cal.h1Min) / factor);
};

// Largest integer difficulty that keeps Delta_min within the cap (decision 2).
export const mStar = (sigma: number, lambda: number, cal: Calibration = CAL): number =>
  Math.floor(mBoundary(sigma, lambda, cal) + 1e-12);

// Gamma tail scale so that d0 + Gamma(shape, scale) has q99 = d0q99 (calibrated numerically).
export const latencyScale = (cal: Calibration = CAL): number => {
  const target = cal.d0q99 - cal.d0;
  // q99 of Gamma(shape, 1) by bisection on the regularized lower incomplete gamma (integer shape only)
  const shape = cal.latencyShape;
  if (!Number.isInteger(shape)) throw new Error('latencyShape must be an integer (Erlang tail)');
  const erlangCdf = (x: number): number => {
    let term = Math.exp(-x);
    let s = 0;
    for (let i = 0; i < shape; i++) {
      s += term;
      term *= x / (i + 1);
    }
    return 1 - s;
  };
  let lo = 0;
  let hi = 100;
  for (let i = 0; i < 200; i++) {
    const mid = (lo + hi) / 2;
    if (erlangCdf(mid) < 0.99) lo = mid;
    else hi = mid;
  }
  return target / ((lo + hi) / 2);
};

// The derived reference point, recomputed (never typed in by hand).
export const referencePoint = (cal: Calibration = CAL) => {
  const { lambda, sigma } = REF;
  const m = mStar(sigma, lambda, cal);
  return {
    epsMax: epsMax(lambda, cal),
    mBoundary: mBoundary(sigma, lambda, cal),
    mStar: m,
    t1: t1(m, cal),
    deltaStar: deltaMin(m, sigma, lambda, cal),
    aH: aH(m, lambda, cal),
    kCrit: kCrit(m, lambda, cal),
    tEvictHours: tEvict(lambda, cal) / SECONDS_PER_HOUR,
    tValidMin: tValidMin(m, cal),
    burstToResident: 1 / (lambda * tValidMin(m, cal)),
    detection6h: detectionProbability(lambda, 6 * SECONDS_PER_HOUR, cal.jStar),
  };
};
