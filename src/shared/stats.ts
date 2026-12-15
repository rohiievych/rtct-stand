// Small numerical helpers shared by the experiments of the shared-check model.

// Exact binomial machinery for the Clopper–Pearson interval (regularised incomplete beta).
export const lgamma = (z: number): number => {
  const g = 7;
  const c = [0.99999999999980993, 676.5203681218851, -1259.1392167224028, 771.32342877765313, -176.61502916214059, 12.507343278686905, -0.13857109526572012, 9.9843695780195716e-6, 1.5056327351493116e-7];
  if (z < 0.5) return Math.log(Math.PI / Math.sin(Math.PI * z)) - lgamma(1 - z);
  z -= 1;
  let x = c[0];
  for (let i = 1; i < g + 2; i++) x += c[i] / (z + i);
  const t = z + g + 0.5;
  return 0.5 * Math.log(2 * Math.PI) + (z + 0.5) * Math.log(t) - t + Math.log(x);
};
const betacf = (a: number, b: number, x: number): number => {
  const MAXIT = 1000;
  const EPSB = 3e-14;
  const FPMIN = 1e-300;
  const qab = a + b;
  const qap = a + 1;
  const qam = a - 1;
  let c = 1;
  let d = 1 - (qab * x) / qap;
  if (Math.abs(d) < FPMIN) d = FPMIN;
  d = 1 / d;
  let h = d;
  for (let m = 1; m <= MAXIT; m++) {
    const m2 = 2 * m;
    let aa = (m * (b - m) * x) / ((qam + m2) * (a + m2));
    d = 1 + aa * d;
    if (Math.abs(d) < FPMIN) d = FPMIN;
    c = 1 + aa / c;
    if (Math.abs(c) < FPMIN) c = FPMIN;
    d = 1 / d;
    h *= d * c;
    aa = (-(a + m) * (qab + m) * x) / ((a + m2) * (qap + m2));
    d = 1 + aa * d;
    if (Math.abs(d) < FPMIN) d = FPMIN;
    c = 1 + aa / c;
    if (Math.abs(c) < FPMIN) c = FPMIN;
    d = 1 / d;
    const del = d * c;
    h *= del;
    if (Math.abs(del - 1) < EPSB) break;
  }
  return h;
};
// I_x(a, b)
export const betaInc = (x: number, a: number, b: number): number => {
  if (x <= 0) return 0;
  if (x >= 1) return 1;
  const bt = Math.exp(lgamma(a + b) - lgamma(a) - lgamma(b) + a * Math.log(x) + b * Math.log(1 - x));
  return x < (a + 1) / (a + b + 2) ? (bt * betacf(a, b, x)) / a : 1 - (bt * betacf(b, a, 1 - x)) / b;
};
const betaQuantile = (q: number, a: number, b: number): number => {
  let lo = 0;
  let hi = 1;
  for (let i = 0; i < 200; i++) {
    const mid = (lo + hi) / 2;
    if (betaInc(mid, a, b) < q) lo = mid;
    else hi = mid;
  }
  return (lo + hi) / 2;
};
// Clopper–Pearson interval of level 1 − alpha for x successes out of n.
export const clopperPearson = (x: number, n: number, alpha: number): [number, number] => [
  x === 0 ? 0 : betaQuantile(alpha / 2, x, n - x + 1),
  x === n ? 1 : betaQuantile(1 - alpha / 2, x + 1, n - x),
];

// Γ(z) for z > 0.
export const gammaFn = (z: number): number => Math.exp(lgamma(z));

// Exact two-sided Poisson interval of level 1 − alpha for an observed count x (Garwood), via the
// chi-square / gamma relation expressed with the regularised incomplete beta limit (bisection on the CDF).
export const poissonCdf = (x: number, mean: number): number => {
  if (x < 0) return 0;
  let term = Math.exp(-mean);
  let s = term;
  for (let k = 1; k <= x; k++) {
    term *= mean / k;
    s += term;
  }
  return Math.min(1, s);
};
export const poissonInterval = (x: number, alpha: number): [number, number] => {
  const solve = (f: (m: number) => number, target: number): number => {
    let lo = 0;
    let hi = Math.max(10, 4 * (x + 10));
    for (let i = 0; i < 200; i++) {
      const mid = (lo + hi) / 2;
      if (f(mid) > target) lo = mid;
      else hi = mid;
    }
    return (lo + hi) / 2;
  };
  // lower: P(X ≥ x | m) = alpha/2  <=>  P(X ≤ x − 1 | m) = 1 − alpha/2; upper: P(X ≤ x | m) = alpha/2
  const lower = x === 0 ? 0 : solve((m) => poissonCdf(x - 1, m), 1 - alpha / 2);
  const upper = solve((m) => poissonCdf(x, m), alpha / 2);
  return [lower, upper];
};
