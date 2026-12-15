// Result 3: feasible region of theta = (m, lambda, Delta), location of the optimum, and comparison
// with the classical difficulty-only adjustment.

import { CAL, REF, t1, deltaMin, aH, epsMax, sqrtStaffing, mBoundary, SECONDS_PER_DAY } from '../params.ts';
import { Rng } from '../rng.ts';
import type { Experiment } from './types.ts';

const K_REF = 1e6;
const LAMBDA_REF = 1 / 3600;
const Z = 1.64;

// Daily cost of holding K_REF identities (computation only), base of Sec(theta) in (4.3).
const cDay = (m: number, lambda: number): number => {
  const a = K_REF * lambda * t1(m);
  const channels = sqrtStaffing(a, Z);
  return channels * CAL.pC * SECONDS_PER_DAY + K_REF * lambda * SECONDS_PER_DAY * 2 ** m * CAL.eOpCpu * CAL.pE;
};

// Objective (4.1) with (4.3), unit weights.
export const objective = (m: number, lambda: number, w = [1, 1, 1]): number =>
  w[0] * Math.log10(cDay(m, lambda)) - w[1] * (aH(m, lambda) / CAL.rhoMax) - w[2] * (lambda / LAMBDA_REF);

const feasible = (m: number, lambda: number, sigma: number) => {
  const dMin = deltaMin(m, sigma, lambda);
  const g1 = dMin - CAL.deltaCap; // response-time cap
  const g2 = aH(m, lambda) - CAL.rhoMax; // honest load budget
  return { dMin, g1, g2, ok: g1 <= 0 && g2 <= 0 };
};

export const feasibleRegion: Experiment = {
  slug: 'feasible-region',
  title: 'Область допустимих режимів і положення оптимуму',
  result: 'Результат 3',
  prediction:
    'Оптимум спільного налаштування (m, λ, Δ) лежить на межі області, заданої обмеженнями чесної сторони, а не всередині неї; налаштування лише складності або виходить за межу, або дає менше значення цільової функції.',
  params: {
    m: { from: 10, to: 32, step: 0.01 },
    lambdaPerHour: { from: 1 / 24, to: 60, points: 121, scale: 'log' },
    sigma: 0,
    weights: [1, 1, 1],
    kRef: K_REF,
    zBeta: Z,
    deltaCap: CAL.deltaCap,
    tBoot: [5, 10, 20, 40],
    daaTargetSeconds: [1, 2, 5, 10, 20, 30, 60, 300],
    daaEpochSolves: 64,
    daaEpochs: 200,
  },
  run: (seed) => {
    const p = feasibleRegion.params as { lambdaPerHour: { from: number; to: number; points: number }; tBoot: number[]; daaTargetSeconds: number[]; daaEpochSolves: number; daaEpochs: number };
    const sigma = 0;
    const ms: number[] = [];
    for (let m = 10; m <= 32 + 1e-9; m += 0.01) ms.push(Math.round(m * 100) / 100);
    const lams: number[] = [];
    const { from, to, points } = p.lambdaPerHour;
    for (let i = 0; i < points; i++) lams.push((from * (to / from) ** (i / (points - 1))) / 3600);

    // Grid optimum over the feasible set (Delta = Delta_min by the monotonicity argument (4.4)).
    let best = { J: -Infinity, m: 0, lambda: 0, dMin: 0, g1: 0, g2: 0 };
    let bestInterior = { J: -Infinity, m: 0, lambda: 0 };
    const map: { lambdaPerHour: number; mMaxFeasible: number | null; mBestAtLambda: number | null; JBest: number | null }[] = [];
    for (const lambda of lams) {
      let mMax: number | null = null;
      let bestAt = { J: -Infinity, m: 0 };
      for (const m of ms) {
        const f = feasible(m, lambda, sigma);
        if (!f.ok) continue;
        mMax = m;
        const J = objective(m, lambda);
        if (J > bestAt.J) bestAt = { J, m };
        if (J > best.J) best = { J, m, lambda, dMin: f.dMin, g1: f.g1, g2: f.g2 };
        // interior: both constraints slack by at least 10 %
        if (f.dMin <= 0.9 * CAL.deltaCap && aH(m, lambda) <= 0.9 * CAL.rhoMax && J > bestInterior.J) bestInterior = { J, m, lambda };
      }
      map.push({ lambdaPerHour: lambda * 3600, mMaxFeasible: mMax, mBestAtLambda: mMax === null ? null : bestAt.m, JBest: mMax === null ? null : bestAt.J });
    }
    const atBoundary = best.m >= mBoundary(sigma, best.lambda) - 0.011;
    // Unconstrained stationary point in m at the reference intensity (4.11).
    const mStat = Math.log2((CAL.rhoMax * CAL.h1Min * Math.log10(2)) / (REF.lambda * Math.log(2)));

    // Region where unpredictability pays (2.15) and false rejections are within budget (2.10):
    // Delta_min(m) <= Delta < t_boot + t_solve, adversary's t_solve -> sigma t1 (sigma = 0: ~0).
    const bootRegion = p.tBoot.map((tb) => {
      const ok = ms.filter((m) => deltaMin(m, sigma, REF.lambda) < tb + sigma * t1(m) && deltaMin(m, sigma, REF.lambda) <= CAL.deltaCap);
      return { tBoot: tb, nonEmpty: ok.length > 0, mMax: ok.length ? ok[ok.length - 1] : null };
    });

    // Classical difficulty-only adjustment: D_new = D_old * clamp(T_expected / T_actual, 1/4, 4),
    // T_actual = mean solve time of the typical node (h1) over an epoch; lambda and Delta fixed.
    const rng = new Rng(seed);
    const daa = p.daaTargetSeconds.map((target) => {
      const r = rng.fork(target);
      let m = 16;
      for (let e = 0; e < p.daaEpochs; e++) {
        let s = 0;
        for (let i = 0; i < p.daaEpochSolves; i++) s += (2 ** m / CAL.h1) * r.exp();
        const actual = s / p.daaEpochSolves;
        m += Math.log2(Math.min(4, Math.max(0.25, target / actual)));
      }
      const f = feasible(m, REF.lambda, sigma);
      return { targetSeconds: target, m, deltaMin: f.dMin, feasible: f.ok, J: objective(m, REF.lambda), JBestAtSameLambda: objective(Math.floor(mBoundary(sigma, REF.lambda) * 100) / 100, REF.lambda) };
    });

    return {
      reference: { m: REF.m, lambdaPerHour: 1, epsMax: epsMax(REF.lambda), mBoundary: mBoundary(sigma, REF.lambda) },
      optimum: { ...best, lambdaPerHour: best.lambda * 3600, atResponseTimeBoundary: atBoundary },
      bestInterior: { ...bestInterior, lambdaPerHour: bestInterior.lambda * 3600 },
      mStat,
      deltaMinAtMStat: deltaMin(mStat, sigma, REF.lambda),
      map,
      bootRegion,
      daa,
    };
  },
};
