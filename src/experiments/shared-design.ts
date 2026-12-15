// Parameter-level experiments of the shared-check concept (specification of 2026-12-10, sections 2.7–2.9):
// the feasible region and the optimum with the adversary advantage coefficient as the security criterion,
// the spread of beacon pulse receipt, and false evictions under honest churn with the influence quota.

import { CAL, REF, t1, deltaMin, epsMax } from '../params.ts';
import { Rng } from '../rng.ts';
import { PulseServer } from '../shared/pulse.ts';
import { Scope, summarize, type ScopeConfig } from '../shared/scope.ts';
import { clopperPearson, poissonInterval } from '../shared/stats.ts';
import { STRATEGIES, scopeBase, etaOf, poissonQuantile } from './shared.ts';
import type { Experiment } from './types.ts';

const HOUR = 3600;
const DAY = 86400;
const YEAR = 365 * DAY;
const EPS = epsMax(REF.lambda);

// ------------------------------------------------------------------------------------------------
// 7. feasible-region-shared (spec 2.7)
const K_REF = 1e4;
const LAMBDA_REF = 1 / HOUR;
const T_EVICT_MAX = 3 * HOUR;
const WEIGHTS: [number, number, number][] = [
  [1, 1, 1],
  [1, 0.1, 0.1],
  [1, 10, 10],
  [1, 1, 0],
  [1, 0, 1],
];
const M_FROM = 16;
const M_TO = 30;
const M_STEP = 0.05;
const DELTA_STEP = 0.1;

// η for a scope check: σ = 0 continuous; σ = 1 with migration continuous (main), without it floored.
const etaAt = (delta: number, tSkew: number, r: number, m: number, floor: boolean): number => {
  const v = ((delta + tSkew) * r) / t1(m);
  return floor ? Math.floor(v + 1e-9) : v;
};

// Sec = log10 C_day: daily cost of holding K_REF identities in one scope (channels held permanently, since
// rental is impossible under an unpredictable pulse, plus the energy of K_REF solutions per pulse on ASIC).
export const secShared = (m: number, lambda: number, eta: number): number =>
  Math.log10((DAY * CAL.pC * K_REF) / eta + DAY * lambda * K_REF * 2 ** m * CAL.eOpAsic * CAL.pE);

const oComp = (m: number, lambda: number): number => (lambda * t1(m)) / CAL.rhoMax;
const oComm = (lambda: number): number => lambda / LAMBDA_REF;

// Logarithmic λ grid from 1/86400 to 1/60 s⁻¹ that contains 1/3600 exactly (two segments, about 40 points
// per decade).
const lambdaGrid = (): number[] => {
  const lo = 1 / DAY;
  const mid = 1 / HOUR;
  const hi = 1 / 60;
  const f = 10 ** (1 / 40);
  const n1 = Math.round(Math.log(mid / lo) / Math.log(f));
  const n2 = Math.round(Math.log(hi / mid) / Math.log(f));
  const out: number[] = [];
  for (let i = 0; i < n1; i++) out.push(lo * (mid / lo) ** (i / n1));
  for (let i = 0; i <= n2; i++) out.push(mid * (hi / mid) ** (i / n2));
  return out;
};

interface Variant {
  sigma: 0 | 1;
  r: number;
  tSkew: number;
  floor: boolean; // σ = 1 without migration of the sequential state
}

interface RegionRow extends Variant {
  weights: [number, number, number];
  mStar: number;
  lambdaStarPerHour: number;
  deltaStar: number;
  deltaLow: number;
  deltaStepsAboveLow: number;
  deltaTieUpTo: number;
  tie: boolean;
  eta: number;
  sec: number;
  J: number;
  cDayUsd: number;
  oComp: number;
  oComm: number;
  epsMax: number;
  position: string;
  mContinuous: number;
  mIntegerBest: number;
  mIntegerMaxFeasible: number;
  hypothesisA: boolean;
  hypothesisB: boolean;
}

const variants = (): Variant[] => {
  const out: Variant[] = [];
  for (const sigma of [0, 1] as const)
    for (const r of [1, 4, 28])
      for (const tSkew of [0, 2])
        for (const floor of sigma === 1 ? [false, true] : [false]) out.push({ sigma, r, tSkew, floor });
  return out;
};

export const feasibleRegionShared: Experiment = {
  slug: 'feasible-region-shared',
  title: 'Область допустимих режимів і оптимум за критерієм коефіцієнта переваги супротивника',
  result: 'Результат 3',
  prediction:
    'Гіпотеза (а): у кожному варіанті оптимальне вікно Δ* = Δ_min(m*) + t_skew, тобто обмеження своєчасності чесної сторони активне. Гіпотеза (б): оптимальна інтенсивність λ* дорівнює нижній межі λ = j*/(3 год), заданій обмеженням t_evict ≤ 3 год. Вимір: положення m* (межа Δ_cap, межа ρ_max чи внутрішня точка вздовж Δ = Δ_min); попереднє аналітичне передбачення для σ = 0, r = 1, одиничних ваг — неперервний m* ≈ 22,4 біта, цілочисельний m* = 22. Спростування (а): оптимум із Δ* більшим за Δ_min + t_skew хоча б на один крок сітки.',
  params: {
    m: { from: M_FROM, to: M_TO, step: M_STEP },
    lambda: { from: '1/86400', to: '1/60', scale: 'log', pointsPerDecade: 40, contains: '1/3600', points: lambdaGrid().length },
    delta: { from: 'Δ_min(m, σ, λ) + t_skew', to: CAL.deltaCap, step: DELTA_STEP },
    sigma: [0, 1],
    r: [1, 4, 28],
    tSkew: [0, 2],
    sigma1Migration: [true, false],
    weights: WEIGHTS,
    kRef: K_REF,
    lambdaRef: '1/3600',
    rhoMax: CAL.rhoMax,
    tEvictMax: T_EVICT_MAX,
    eOpAsic: CAL.eOpAsic,
    pE: CAL.pE,
    pC: CAL.pC,
    deviation:
      'Специфікація 2.7 каже «для σ = 1 — з округленням униз»; за уточненням 0.2 (пропозиція У) основний варіант σ = 1 — з перенесенням стану між каналами, η без округлення; варіант з округленням униз (без перенесення) подано як другорядний.',
  },
  run: (_seed, log) => {
    const lams = lambdaGrid();
    const ms: number[] = [];
    for (let i = 0; M_FROM + i * M_STEP <= M_TO + 1e-9; i++) ms.push(Math.round((M_FROM + i * M_STEP) * 100) / 100);
    const lamMinEvict = CAL.jStar / T_EVICT_MAX;
    const rows: RegionRow[] = [];
    for (const v of variants()) {
      type Best = { J: number; m: number; lambda: number; delta: number; dLo: number; j: number; sec: number; eta: number };
      const best: Best[] = WEIGHTS.map(() => ({ J: -Infinity, m: 0, lambda: 0, delta: 0, dLo: 0, j: 0, sec: 0, eta: 0 }));
      for (const lambda of lams) {
        if (CAL.jStar / lambda > T_EVICT_MAX * (1 + 1e-12)) continue;
        const om = oComm(lambda);
        for (const m of ms) {
          if (lambda * t1(m) > CAL.rhoMax) continue;
          const dLo = deltaMin(m, v.sigma, lambda) + v.tSkew;
          if (dLo > CAL.deltaCap) continue;
          const oc = oComp(m, lambda);
          for (let j = 0; dLo + j * DELTA_STEP <= CAL.deltaCap + 1e-9; j++) {
            const delta = dLo + j * DELTA_STEP;
            const eta = etaAt(delta, v.tSkew, v.r, m, v.floor);
            const sec = secShared(m, lambda, eta);
            for (let w = 0; w < WEIGHTS.length; w++) {
              const [w1, w2, w3] = WEIGHTS[w];
              const J = w1 * sec - w2 * oc - w3 * om;
              if (J > best[w].J) best[w] = { J, m, lambda, delta, dLo, j, sec, eta };
            }
          }
        }
      }
      for (let w = 0; w < WEIGHTS.length; w++) {
        const b = best[w];
        const [w1, w2, w3] = WEIGHTS[w];
        const Jat = (m: number, lambda: number, delta: number): number => w1 * secShared(m, lambda, etaAt(delta, v.tSkew, v.r, m, v.floor)) - w2 * oComp(m, lambda) - w3 * oComm(lambda);
        // Δ values tied with the optimum at the same (m*, λ*) (the floored variant has flat steps)
        let tieTo = b.dLo;
        for (let j = 1; b.dLo + j * DELTA_STEP <= CAL.deltaCap + 1e-9; j++) {
          const d = b.dLo + j * DELTA_STEP;
          if (Jat(b.m, b.lambda, d) >= b.J - 1e-12) tieTo = d;
          else break;
        }
        const next = b.m + M_STEP;
        const position =
          b.m >= M_TO - 1e-9
            ? 'grid-edge'
            : deltaMin(next, v.sigma, b.lambda) + v.tSkew > CAL.deltaCap
              ? 'delta-cap'
              : b.lambda * t1(next) > CAL.rhoMax
                ? 'rho-max'
                : b.m <= M_FROM + 1e-9
                  ? 'grid-edge-low'
                  : 'interior';
        // continuous refinement along Δ = Δ_min(m) + t_skew at λ*, step 0.001 bit
        let cont = { J: -Infinity, m: 0 };
        for (let i = 0; M_FROM + i * 0.001 <= M_TO + 1e-9; i++) {
          const m = M_FROM + i * 0.001;
          if (b.lambda * t1(m) > CAL.rhoMax) continue;
          const dLo = deltaMin(m, v.sigma, b.lambda) + v.tSkew;
          if (dLo > CAL.deltaCap) continue;
          const J = Jat(m, b.lambda, dLo);
          if (J > cont.J) cont = { J, m };
        }
        // integer difficulties along the same curve
        let intBest = { J: -Infinity, m: 0 };
        let intMax = 0;
        for (let m = M_FROM; m <= M_TO; m++) {
          if (b.lambda * t1(m) > CAL.rhoMax) continue;
          const dLo = deltaMin(m, v.sigma, b.lambda) + v.tSkew;
          if (dLo > CAL.deltaCap) continue;
          intMax = m;
          const J = Jat(m, b.lambda, dLo);
          if (J > intBest.J) intBest = { J, m };
        }
        const hypA = b.j === 0;
        const hypB = Math.abs(b.lambda - lamMinEvict) / lamMinEvict < 1e-9;
        rows.push({
          ...v,
          weights: WEIGHTS[w],
          mStar: b.m,
          lambdaStarPerHour: b.lambda * HOUR,
          deltaStar: b.delta,
          deltaLow: b.dLo,
          deltaStepsAboveLow: b.j,
          deltaTieUpTo: tieTo,
          tie: tieTo > b.dLo + 1e-9,
          eta: b.eta,
          sec: b.sec,
          J: b.J,
          cDayUsd: 10 ** b.sec,
          oComp: oComp(b.m, b.lambda),
          oComm: oComm(b.lambda),
          epsMax: epsMax(b.lambda),
          position,
          mContinuous: Math.round(cont.m * 1000) / 1000,
          mIntegerBest: intBest.m,
          mIntegerMaxFeasible: intMax,
          hypothesisA: hypA,
          hypothesisB: hypB,
        });
      }
      const r0 = rows[rows.length - WEIGHTS.length];
      log(`σ=${v.sigma} r=${v.r} skew=${v.tSkew}${v.floor ? ' floor' : ''}: m*=${r0.mStar} (cont ${r0.mContinuous}, int ${r0.mIntegerBest}/${r0.mIntegerMaxFeasible}) λ*=${r0.lambdaStarPerHour.toFixed(3)}/h Δ*=${r0.deltaStar.toFixed(2)} (+${r0.deltaStepsAboveLow}) η=${r0.eta.toFixed(3)} ${r0.position}`);
    }

    // Figure data at λ = 1/3600, r = 1, t_skew = 0: Sec over (m, Δ), Δ_min(m), the ρ_max bound, J along Δ = Δ_min.
    const lam = LAMBDA_REF;
    // Sec depends on Δ only through η = Δ·r/t1 (the same law for σ = 0 and for σ = 1 with migration), so
    // one map serves both; the feasible part lies above the curve Δ_min(m, σ) and below Δ_cap.
    const mAxis: number[] = [];
    for (let i = 0; M_FROM + i * 0.1 <= M_TO + 1e-9; i++) mAxis.push(Math.round((M_FROM + i * 0.1) * 10) / 10);
    const deltaAxis: number[] = [];
    for (let i = 1; i * 0.5 <= CAL.deltaCap + 1e-9; i++) deltaAxis.push(i * 0.5);
    const secMap = deltaAxis.map((d) => mAxis.map((m) => secShared(m, lam, etaAt(d, 0, 1, m, false))));
    const optOf = (sigma: 0 | 1) => {
      const o = rows.find((r) => r.sigma === sigma && r.r === 1 && r.tSkew === 0 && !r.floor && r.weights.join() === '1,1,1')!;
      return { sigma, m: o.mStar, delta: o.deltaStar, mContinuous: o.mContinuous, position: o.position };
    };
    const map = {
      lambdaPerHour: 1, r: 1, tSkew: 0, mAxis, deltaAxis, sec: secMap,
      deltaMin: mAxis.map((m) => ({ m, sigma0: deltaMin(m, 0, lam), sigma1: deltaMin(m, 1, lam) })),
      deltaCap: CAL.deltaCap, mRho: Math.log2((CAL.rhoMax / lam) * CAL.h1Min), optimum: [optOf(0), optOf(1)],
    };
    const along = ms.map((m) => {
      const pt = (sigma: 0 | 1) => {
        const d = deltaMin(m, sigma, lam);
        if (d > CAL.deltaCap || lam * t1(m) > CAL.rhoMax) return null;
        return secShared(m, lam, etaAt(d, 0, 1, m, false)) - oComp(m, lam) - oComm(lam);
      };
      return { m, J0: pt(0), J1: pt(1) };
    });

    const aFails = rows.filter((r) => !r.hypothesisA && !r.floor).length;
    const aFailsFloor = rows.filter((r) => !r.hypothesisA && r.floor).length;
    const bFails = rows.filter((r) => !r.hypothesisB).length;
    const ref = rows.find((r) => r.sigma === 0 && r.r === 1 && r.tSkew === 0 && r.weights.join() === '1,1,1')!;
    return {
      rows,
      figure: { map, along },
      reference: { mContinuous: ref.mContinuous, mInteger: ref.mIntegerBest, mIntegerMaxFeasible: ref.mIntegerMaxFeasible, predictedContinuous: 22.4, position: ref.position },
      aFails,
      aFailsFloor,
      bFails,
      verdict: {
        a: aFails === 0 ? 'confirmed' : 'falsified',
        aFloorVariant: aFailsFloor === 0 ? 'confirmed' : 'measurement',
        b: bFails === 0 ? 'confirmed' : 'falsified',
        mStar: 'measurement',
      },
    };
  },
};

// ------------------------------------------------------------------------------------------------
// 8. beacon-skew (spec 2.8)
// Honest side: the scope model (1000 honest identities, 30 days), prover and verifier receive the pulse at
// independent u, v ~ U[0, t_skew]; on time if u + R − v ≤ Δ. Adversary: receives the pulse first, the
// deadline of each Sybil token is v + Δ; η is measured with the same pulse solver as hardware-advantage.
const SKEWS = [0, 0.5, 1, 2, 5];

const etaMeasured = (sigma: 0 | 1, delta: number, tSkew: number, pulses: number, rng: Rng, devices: number) => {
  const t = t1(REF.m);
  const raw = (delta + tSkew) / t;
  const formula = sigma === 0 ? devices * raw : Math.floor(devices * raw + 1e-9);
  const jobs = sigma === 1 ? Math.max(4096, 8 * Math.ceil(formula + 2)) : Math.max(2000, Math.ceil(20 * (formula + 10)));
  const server = new PulseServer(devices, 1, sigma, t, true);
  const dl = new Float64Array(jobs);
  let sum = 0;
  let sum2 = 0;
  let max = 0;
  for (let p = 0; p < pulses; p++) {
    if (tSkew > 0) {
      let acc = 0;
      for (let i = 0; i < jobs; i++) {
        acc += rng.exp();
        dl[i] = acc;
      }
      const tot = acc + rng.exp();
      for (let i = 0; i < jobs; i++) dl[i] = delta + (tSkew * dl[i]) / tot;
    } else dl.fill(delta);
    server.start();
    let n = 0;
    for (let i = 0; i < jobs; i++) if (server.serve(dl[i], sigma === 0 ? rng.exp() : 1)) n++;
    sum += n;
    sum2 += n * n;
    if (n > max) max = n;
  }
  const mean = sum / pulses;
  const se = Math.sqrt(Math.max(0, sum2 / pulses - mean * mean)) / Math.sqrt(pulses);
  return { etaFormula: raw, totalFormula: formula, mean, se, max, perDevice: (sigma === 0 ? mean : max) / devices };
};

export const beaconSkew: Experiment = {
  slug: 'beacon-skew',
  title: 'Розкид отримання імпульсу маяка: хибні відхилення чесних ідентичностей і коефіцієнт переваги супротивника',
  result: 'Результат 1',
  prediction:
    'Режим (ii) Δ = Δ_min + t_skew дає частку хибних відхилень чесних p_fp ≤ ε_max і η = (Δ_min + 2·t_skew)·r/t₁ для обох σ; режим (i) Δ = Δ_min дає p_fp > ε_max за t_skew > 0. Спростування: у режимі (ii) p_fp > ε_max (нижня межа 99-відсоткового інтервалу Клоппера — Пірсона вища за ε_max) або η вище за формулу.',
  params: { tSkew: SKEWS, sigma: [0, 1], modes: ['(i) Δ = Δ_min', '(ii) Δ = Δ_min + t_skew'], honest: 1000, horizon: '30 діб після розігріву t_mat', etaPulses: { sigma0: 2000, sigma1: 200 }, etaDevices: { sigma0: 1, sigma1: 10 }, sigma1Migration: true, r: 1, ciLevel: 0.99, receipt: 'u, v ~ U[0, t_skew] незалежно для доказувача і верифікатора; супротивник отримує імпульс першим' },
  run: (seed, log) => {
    const rows = [];
    let i = 0;
    for (const sigma of [0, 1] as const) {
      const dMin = deltaMin(REF.m, sigma, REF.lambda);
      for (const ts of SKEWS) {
        for (const mode of ['i', 'ii'] as const) {
          const window = mode === 'i' ? dMin : dMin + ts;
          const cfg: ScopeConfig = {
            seed: (seed + 7919 * i) >>> 0, honest: 1000, sybils: 0, schedule: 'shared-random', lambda: REF.lambda, m: REF.m, sigma, window, tSkew: ts,
            devices: 0, speed: 1, migrate: true, jStar: CAL.jStar, tMat: 24 * HOUR, weighting: 'quota', committee: 0, committeeBy: 'quota', tAtt: 'next',
            strategy: 'focus', tRegen: 0, advLatency: 0, horizon: 30 * DAY, sampleEvery: HOUR,
          };
          const res = new Scope(cfg).run();
          const [lo, hi] = clopperPearson(res.honestMisses, res.honestChecks, 0.01);
          const pfp = res.honestMisses / res.honestChecks;
          const eta = etaMeasured(sigma, window, ts, sigma === 0 ? 2000 : 200, new Rng((seed + 104729 * i + 1) >>> 0), sigma === 0 ? 1 : 10);
          const etaPredictedModeII = (dMin + 2 * ts) / t1(REF.m);
          const etaAbove = sigma === 0 ? eta.mean > eta.totalFormula + 3 * eta.se : eta.max > eta.totalFormula;
          const row = {
            sigma, tSkew: ts, mode, window, deltaMin: dMin,
            honestChecks: res.honestChecks, honestMisses: res.honestMisses, pFp: pfp, ci99: [lo, hi], epsMax: EPS,
            exceedsEps: lo > EPS, // statistically significant exceedance
            withinEps: hi <= EPS,
            honestEvictionsPerNodeYear: (res.honestEvictions / 1000) * (YEAR / (cfg.horizon + cfg.tMat)),
            etaFormula: eta.etaFormula, etaPredictedModeII: mode === 'ii' ? etaPredictedModeII : null, etaPerDevice: eta.perDevice, etaMean: eta.mean, etaSe: eta.se, etaMax: eta.max, etaTotalFormula: eta.totalFormula, etaAboveFormula: etaAbove,
          };
          rows.push(row);
          log(`σ=${sigma} skew=${ts} (${mode}): p_fp=${pfp.toExponential(3)} [${lo.toExponential(2)}, ${hi.toExponential(2)}] ε=${EPS.toExponential(3)} η/dev=${eta.perDevice.toFixed(3)} (formula ${eta.etaFormula.toFixed(3)})`);
          i++;
        }
      }
    }
    const fails = rows.filter((r) => r.mode === 'ii' && (r.exceedsEps || r.etaAboveFormula)).length;
    const modeIExceeds = rows.filter((r) => r.mode === 'i' && r.tSkew > 0).map((r) => ({ sigma: r.sigma, tSkew: r.tSkew, exceedsEps: r.exceedsEps, pFp: r.pFp }));
    return { rows, fails, modeIExceeds, verdict: { modeII: fails === 0 ? 'confirmed' : 'falsified', modeI: 'measurement' } };
  },
};

// ------------------------------------------------------------------------------------------------
// 9. honest-churn-quota (spec 2.9)
// Online and offline periods of honest nodes: Weibull with a common shape κ; offline mean = online mean ·
// (1 − a)/a for availability a (ПРИПУЩЕНО: the specification fixes only the session law). A node absent at
// j* consecutive pulses is evicted legitimately; an eviction is false if all j* missed pulses were online.
const SHAPES = [0.3, 0.45, 0.6];
const SESSION_MEANS_H = [1, 6, 24];
const AVAILABILITY = [0.5, 0.9];

export const honestChurnQuota: Experiment = {
  slug: 'honest-churn-quota',
  title: 'Відтік чесних вузлів: хибні вилучення і квота впливу за спільної перевірки',
  result: 'Результат 1',
  prediction:
    'Хибні вилучення присутніх вузлів (усі j* пропущені імпульси — у стані «на зв’язку») не перевищують δ = 0,01 на вузол за рік; межа твердження 3 виконується, якщо k_h замінити на очікувану кількість присутніх чесних ідентичностей: середня частка впливу ≤ η·M/(η·M + (1 − ε_max)·a·k_h) + 0,01. Спростування: нижня межа 99-відсоткового інтервалу Пуассона для хибних вилучень вища за δ або перевищення межі з поправкою.',
  params: {
    sigma: 0,
    honest: 1000,
    shape: SHAPES,
    meanSessionHours: SESSION_MEANS_H,
    availability: AVAILABILITY,
    offlineLaw: 'Вейбулл тієї ж форми, середнє = середня сесія·(1 − a)/a (ПРИПУЩЕНО)',
    horizonDays: 365,
    burnInDays: 30,
    adversary: { targetShare: 0.2, devices: 'M = round(p/(1−p)·(1−ε_max)·k_h/η)', strategy: 'focus', sybils: '⌈10·η·M⌉' },
    falseEviction: 'усі j* пропущені імпульси поспіль — у стані «на зв’язку»',
    ciLevel: 0.99,
  },
  run: (seed, log) => {
    const sigma = 0 as const;
    const delta = deltaMin(REF.m, sigma, REF.lambda);
    const eta = delta / t1(REF.m);
    const p = 0.2;
    const M = Math.round((p / (1 - p)) * (1 - EPS) * 1000 / eta);
    const rows = [];
    let i = 0;
    const cases: ({ shape: number; meanOnH: number; a: number } | null)[] = [null];
    for (const shape of SHAPES) for (const meanOnH of SESSION_MEANS_H) for (const a of AVAILABILITY) cases.push({ shape, meanOnH, a });
    for (const c of cases) {
      const cfg: ScopeConfig = {
        seed: (seed + 15485863 * i) >>> 0, honest: 1000, sybils: Math.ceil(10 * eta * M), schedule: 'shared-random', lambda: REF.lambda, m: REF.m, sigma, window: delta, tSkew: 0,
        devices: M, speed: 1, migrate: true, jStar: CAL.jStar, tMat: 24 * HOUR, weighting: 'quota', committee: 0, committeeBy: 'quota', tAtt: 'next',
        strategy: 'focus', tRegen: 0, advLatency: 0, horizon: 365 * DAY, sampleEvery: HOUR,
        ...(c ? { churn: { shape: c.shape, meanOn: c.meanOnH * HOUR, meanOff: (c.meanOnH * HOUR * (1 - c.a)) / c.a, burnIn: 30 * DAY } } : {}),
      };
      const res = new Scope(cfg).run();
      const s = summarize(res);
      const cs = res.churn;
      const years = cfg.horizon / YEAR;
      const nodeYears = 1000 * years;
      const falseEv = cs ? cs.evictAllPresent : res.honestEvictions;
      const [fLo, fHi] = poissonInterval(falseEv, 0.01);
      const aReal = cs ? cs.onlineNodePulses / (1000 * cs.pulses) : 1;
      const aNominal = c ? c.a : 1;
      const boundNominal = (eta * M) / (eta * M + (1 - EPS) * aNominal * 1000);
      const boundRealized = (eta * M) / (eta * M + s.honestPassesPerRecord);
      const row = {
        shape: c?.shape ?? null, meanSessionHours: c?.meanOnH ?? null, availability: aNominal, availabilityRealized: aReal,
        M, eta, sybils: cfg.sybils,
        falseEvictions: falseEv, falseEvictionsPerNodeYear: falseEv / nodeYears, ci99PerNodeYear: [fLo / nodeYears, fHi / nodeYears], delta: CAL.delta,
        falseEvictionsPerOnlineNodeYear: falseEv / (nodeYears * aReal),
        mixedEvictionsOnlineAtEnd: cs?.evictMixedPresentAtEnd ?? 0, mixedEvictionsOfflineAtEnd: cs?.evictMixedAbsentAtEnd ?? 0, absentEvictions: cs?.evictAllAbsent ?? 0,
        mixedOnlineAtEndPerNodeYear: (cs?.evictMixedPresentAtEnd ?? 0) / nodeYears,
        pFpOnline: cs ? cs.presentMisses / Math.max(1, cs.presentChecks) : s.honestMissRate,
        honestPassesPerPulse: s.honestPassesPerRecord, expectedPassesPerPulse: (1 - EPS) * aNominal * 1000,
        quotaHonestMean: s.quotaHonestMean, quotaHonestExpected: (1 - EPS) * aNominal * 1000 * REF.lambda * 24 * HOUR,
        quotaRetention: s.quotaHonestMean / ((1 - EPS) * aNominal * 1000 * REF.lambda * 24 * HOUR),
        influenceMean: s.influenceMean, influenceMax: s.influenceMax, boundNominal, boundRealized,
        falseEvictionFails: fLo / nodeYears > CAL.delta,
        boundFails: s.influenceMean > boundNominal + 0.01,
      };
      rows.push(row);
      log(`${c ? `κ=${c.shape} mean=${c.meanOnH} h a=${c.a}` : 'no churn'}: false=${falseEv} (${row.falseEvictionsPerNodeYear.toExponential(2)}/node·yr) mixed=${row.mixedEvictionsOnlineAtEnd} absent=${row.absentEvictions} infl=${s.influenceMean.toFixed(4)} bound=${boundNominal.toFixed(4)} a=${aReal.toFixed(3)}`);
      i++;
    }
    const evFails = rows.filter((r) => r.falseEvictionFails).length;
    const bFails = rows.filter((r) => r.boundFails).length;
    return { rows, evFails, bFails, verdict: { falseEvictions: evFails === 0 ? 'confirmed' : 'falsified', claim3WithAvailability: bFails === 0 ? 'confirmed' : 'falsified' } };
  },
};

// ------------------------------------------------------------------------------------------------
// quota-retention (request of the dissertation thread, 2026-12-10 01:13 UTC): the rule «eviction does not
// reset the quota». Q_i counts the checks key i passed in the window t_mat regardless of evictions; an evicted
// identity neither votes nor is drawn to committees until it is back; the re-entry delay is unchanged.
// Three parts with the configurations (and seeds) of honest-churn-quota, honest-majority and quota-rotation.
export const quotaRetention: Experiment = {
  slug: 'quota-retention',
  title: 'Правило «вилучення не обнуляє квоту»: відтік чесних вузлів, комітет верифікаторів і ротація ідентичностей',
  result: 'Результат 1',
  prediction:
    '1) Відтік чесних вузлів: середня частка впливу ≤ η·M/(η·M + (1 − ε_max)·a·k_h) + 0,01 у кожній із 18 конфігурацій; спростування — перевищення хоча б в одній. 2) Комітет за квотою (c ∈ {7, 15, 31}, t_att = Δ + d₀^(q), p ∈ {0,2; 0,3; 0,4}): вимір — чи зникає колапс за p = 0,3, c = 15 і за p = 0,4, c = 31 (очікування: зворотний зв’язок слабшає). 3) Ротація ідентичностей: межі прийнятих токенів за імпульс, як у прогоні «ротація і квота», і частка впливу ≤ η·M/(η·M + Q_h) + 0,01 для всіх п’яти стратегій; спростування — перевищення.',
  params: {
    rule: 'keep: Q_i — пройдені ключем i перевірки у вікні t_mat незалежно від вилучень; вилучена ідентичність не голосує, не входить до таблиць і комітетів, доки не повернеться; затримка повторного входу без змін',
    churn: { configurations: 'як у прогоні відтоку чесних вузлів: κ ∈ {0,3; 0,45; 0,6}, середня сесія 1, 6, 24 год, a ∈ {0,5; 0,9}, рік, σ = 0, p = 0,2', seeds: 'ті самі' },
    committee: { sigma: [0, 1], p: [0.2, 0.3, 0.4], c: [7, 15, 31], tAtt: 'Δ + d₀^(q)', committeeBy: 'quota', rules: ['reset', 'keep'], horizonDays: 30, seeds: 'ті самі, що в прогоні чесної більшості' },
    rotation: { sigma: [0, 1], M: [10, 20, 50, 100], strategies: 'п’ять стратегій прогону «ротація і квота»', seeds: 'ті самі' },
    collapse: 'середня частка впливу перевищує η·M/(η·M + Q_h) більш ніж на 0,1',
  },
  run: (seed, log) => {
    // 1) churn
    const sigma0 = 0 as const;
    const delta0 = deltaMin(REF.m, sigma0, REF.lambda);
    const eta0 = delta0 / t1(REF.m);
    const M0 = Math.round((0.2 / 0.8) * (1 - EPS) * 1000 / eta0);
    const churnRows = [];
    const cases: ({ shape: number; meanOnH: number; a: number } | null)[] = [null];
    for (const shape of SHAPES) for (const meanOnH of SESSION_MEANS_H) for (const a of AVAILABILITY) cases.push({ shape, meanOnH, a });
    for (let i = 0; i < cases.length; i++) {
      const c = cases[i];
      const cfg: ScopeConfig = {
        seed: (seed + 15485863 * i) >>> 0, honest: 1000, sybils: Math.ceil(10 * eta0 * M0), schedule: 'shared-random', lambda: REF.lambda, m: REF.m, sigma: sigma0, window: delta0, tSkew: 0,
        devices: M0, speed: 1, migrate: true, jStar: CAL.jStar, tMat: 24 * HOUR, weighting: 'quota', committee: 0, committeeBy: 'quota', tAtt: 'next',
        strategy: 'focus', tRegen: 0, advLatency: 0, horizon: 365 * DAY, sampleEvery: HOUR, quotaOnEviction: 'keep',
        ...(c ? { churn: { shape: c.shape, meanOn: c.meanOnH * HOUR, meanOff: (c.meanOnH * HOUR * (1 - c.a)) / c.a, burnIn: 30 * DAY } } : {}),
      };
      const res = new Scope(cfg).run();
      const s = summarize(res);
      const aNominal = c ? c.a : 1;
      const boundNominal = (eta0 * M0) / (eta0 * M0 + (1 - EPS) * aNominal * 1000);
      const nodeYears = 1000 * (cfg.horizon / YEAR);
      const falseEv = res.churn ? res.churn.evictAllPresent : res.honestEvictions;
      churnRows.push({
        shape: c?.shape ?? null, meanSessionHours: c?.meanOnH ?? null, availability: aNominal, availabilityRealized: res.churn ? res.churn.onlineNodePulses / (1000 * res.churn.pulses) : 1,
        M: M0, influenceMean: s.influenceMean, influenceMax: s.influenceMax, boundNominal, pass: s.influenceMean <= boundNominal + 0.01,
        honestPassesPerPulse: s.honestPassesPerRecord, quotaHonestMean: s.quotaHonestMean, quotaAdvMean: s.quotaAdvMean,
        falseEvictionsPerNodeYear: falseEv / nodeYears, absentEvictions: res.churn?.evictAllAbsent ?? 0,
      });
      log(`churn ${c ? `κ=${c.shape} ${c.meanOnH} h a=${c.a}` : 'none'}: infl=${s.influenceMean.toFixed(4)} bound=${boundNominal.toFixed(4)}`);
    }
    const churnFails = churnRows.filter((r) => r.shape !== null && !r.pass).length;

    // 2) committee by quota, both rules, the configurations and seeds of honest-majority
    const committeeRows = [];
    for (const sigma of [0, 1] as const) {
      const delta = deltaMin(REF.m, sigma, REF.lambda);
      const eta = etaOf(sigma, delta, 1, REF.m);
      for (const p of [0.2, 0.3, 0.4]) {
        const M = Math.round((p / (1 - p)) * (1 - EPS) * 1000 / eta);
        const etaM = eta * M;
        for (const c of [7, 15, 31]) {
          for (const rule of ['reset', 'keep'] as const) {
            const r = new Scope(scopeBase(seed, { sigma, window: delta, devices: M, sybils: Math.ceil(10 * etaM), strategy: 'focus', committee: c, committeeBy: 'quota', tAtt: delta + CAL.d0q99, quotaOnEviction: rule })).run();
            const s = summarize(r);
            const bound = etaM / (etaM + (1 - EPS) * 1000);
            const honestEvPerNodeYear = (r.honestEvictions / 1000) * (365 / (r.cfg.horizon / DAY));
            const ps = r.pulses.filter((x) => x.time >= r.cfg.tMat);
            const checked = ps.reduce((a, x) => a + x.checked, 0);
            const captured = ps.reduce((a, x) => a + x.capturedCommittees, 0);
            committeeRows.push({ sigma, p, M, c, rule, influenceMean: s.influenceMean, influenceMax: s.influenceMax, boundNominal: bound, collapse: s.influenceMean > bound + 0.1, honestEvictionsPerNodeYear: honestEvPerNodeYear, honestRejectedPerPulse: s.honestRejectedPerRecord, captureRate: checked ? captured / checked : 0, pAdvMean: s.pAdvMean, quotaHonestMean: s.quotaHonestMean });
            log(`committee σ=${sigma} p=${p} c=${c} ${rule}: infl=${s.influenceMean.toFixed(3)} bound=${bound.toFixed(3)} hEv/node·yr=${honestEvPerNodeYear.toFixed(2)}`);
          }
        }
      }
    }

    // 3) rotation strategies, the configurations and seeds of quota-rotation
    const rotationRows = [];
    for (const sigma of [0, 1] as const) {
      const delta = deltaMin(REF.m, sigma, REF.lambda);
      const eta = etaOf(sigma, delta, 1, REF.m);
      for (const M of [10, 20, 50, 100]) {
        const etaM = eta * M;
        for (const st of STRATEGIES) {
          const S = st.sybils(etaM);
          const res = new Scope(scopeBase(seed + M, { sigma, window: delta, devices: M, sybils: S, strategy: st.strategy, quotaOnEviction: 'keep' })).run();
          const ps = res.pulses.filter((x) => x.time >= res.cfg.tMat);
          const A = ps.map((x) => x.advPasses);
          const n = A.length;
          const mean = A.reduce((a, b) => a + b, 0) / n;
          const max = Math.max(...A);
          const maxBound = sigma === 1 ? Math.floor(etaM + 1e-9) : poissonQuantile(etaM, 0.999 ** (1 / n));
          const sm = summarize(res);
          const bound = etaM / (etaM + sm.honestPassesPerRecord);
          const passTokens = sigma === 1 ? max <= maxBound : mean <= 1.05 * etaM && max <= maxBound;
          const passInfluence = sm.influenceMean <= bound + 0.01;
          rotationRows.push({ sigma, M, eta, etaM, strategy: st.name, sybils: S, meanA: mean, maxA: max, maxBound, influenceMean: sm.influenceMean, influenceMax: sm.influenceMax, bound, quotaAdvMean: sm.quotaAdvMean, presenceMean: sm.presenceMean, pass: passTokens && passInfluence, passTokens, passInfluence });
          log(`rotation σ=${sigma} M=${M} ${st.name}: infl=${sm.influenceMean.toFixed(4)} bound=${bound.toFixed(4)} meanA=${mean.toFixed(2)} max=${max}/${maxBound}`);
        }
      }
    }
    const rotationFails = rotationRows.filter((r) => !r.pass).length;
    const collapseKeep = committeeRows.filter((r) => r.rule === 'keep' && r.collapse).map((r) => ({ sigma: r.sigma, p: r.p, c: r.c }));
    const collapseReset = committeeRows.filter((r) => r.rule === 'reset' && r.collapse).map((r) => ({ sigma: r.sigma, p: r.p, c: r.c }));
    return {
      churn: churnRows,
      committee: committeeRows,
      rotation: rotationRows,
      churnFails,
      rotationFails,
      collapseReset,
      collapseKeep,
      verdict: { churn: churnFails === 0 ? 'confirmed' : 'falsified', committee: 'measurement', rotation: rotationFails === 0 ? 'confirmed' : 'falsified' },
    };
  },
};
