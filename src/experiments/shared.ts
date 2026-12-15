// Experiments of the shared-check concept (Концепція стійкості до атаки Сивілли, 2026-12-09) under the
// specification of 2026-12-10 (Специфікація експериментів). New code paths only: src/shared/*.
// Reference values (spec 0.1): λ = 1/3600 s⁻¹, m = 22, Δ = Δ_min(m, σ), j* = 3, t_mat = 24 h, k_h = 1000,
// r = 1, t_skew = 0, adversary latency 0, horizon 30 days after a warm-up of t_mat.

import { CAL, REF, t1, deltaMin, epsMax } from '../params.ts';
import { Rng } from '../rng.ts';
import { minPool } from '../minpool.ts';
import { minShared } from '../shared/minshared.ts';
import { PulseServer } from '../shared/pulse.ts';
import { Scope, summarize, type ScopeConfig, type Strategy } from '../shared/scope.ts';
import { clopperPearson } from '../shared/stats.ts';
import type { Experiment } from './types.ts';

const HOUR = 3600;
const DAY = 86400;
const EPS = epsMax(REF.lambda);

// Predicted adversary advantage coefficient (spec 0.2 with the correction of 2026-12-10 00:45): tokens per
// device per pulse. σ = 0: mean (Δ + t_skew)·r/t1. σ = 1 with migration of the sequential state (main
// variant): (Δ + t_skew)·r/t1 without a floor, only the total ⌊M·η⌋ is integer; without migration ⌊…⌋ per device.
export const etaOf = (sigma: 0 | 1, delta: number, r: number, m: number, tSkew = 0, migrate = true): number => {
  const v = ((delta + tSkew) * r) / t1(m);
  return sigma === 1 && !migrate ? Math.floor(v + 1e-9) : v;
};

// Tokens M devices deliver per pulse for σ = 1 (common deadline), with or without migration.
export const tokensSigma1 = (M: number, delta: number, r: number, m: number, migrate: boolean): number => {
  const v = (delta * r) / t1(m);
  if (t1(m) / r > delta + 1e-12) return 0;
  return migrate ? Math.floor(M * v + 1e-9) : M * Math.floor(v + 1e-9);
};

// Smallest M whose per-pulse token count n(M) meets a predicate (σ = 1, deterministic).
const smallestM = (pred: (n: number) => boolean, n: (M: number) => number): number => {
  let M = 1;
  while (!pred(n(M))) M++;
  return M;
};

// Pulse count of a minimal-pool search: at least 20 pulses and 200 000 challenges (as horizonFor in result1).
const pulsesFor = (k: number): number => Math.max(20, Math.ceil(200000 / k));

// Poisson quantile by summation (mean up to a few thousand).
export const poissonQuantile = (mean: number, level: number): number => {
  let p = Math.exp(-mean);
  if (p === 0) {
    // normal approximation for large means
    const z = Math.sqrt(2) * erfinv(2 * level - 1);
    return Math.ceil(mean + z * Math.sqrt(mean));
  }
  let cdf = p;
  let k = 0;
  while (cdf < level) {
    k++;
    p *= mean / k;
    cdf += p;
  }
  return k;
};

const erfinv = (x: number): number => {
  const a = 0.147;
  const ln = Math.log(1 - x * x);
  const t = 2 / (Math.PI * a) + ln / 2;
  return Math.sign(x) * Math.sqrt(Math.sqrt(t * t - ln / a) - t);
};

export const scopeBase = (seed: number, over: Partial<ScopeConfig>): ScopeConfig => ({
  seed,
  honest: 1000,
  sybils: 0,
  schedule: 'shared-random',
  lambda: REF.lambda,
  m: REF.m,
  sigma: 0,
  window: deltaMin(REF.m, 0, REF.lambda),
  tSkew: 0,
  devices: 0,
  speed: 1,
  migrate: true,
  jStar: CAL.jStar,
  tMat: 24 * HOUR,
  weighting: 'quota',
  committee: 0,
  committeeBy: 'quota',
  tAtt: 'next',
  strategy: 'focus',
  tRegen: 0,
  advLatency: 0,
  horizon: 30 * DAY,
  sampleEvery: HOUR,
  ...over,
});

// ------------------------------------------------------------------------------------------------
// 0. Consistency control: the new pulse path must reproduce the negative control of the official
//    schedule-comparison run (periodic-sync, σ = 0, k = 250/500/1000 -> 57/108/209 channels).
export const sharedControl: Experiment = {
  slug: 'shared-control',
  title: 'Контроль узгодженості: новий шлях спільної перевірки відтворює від’ємний контроль офіційного прогону',
  result: 'Стенд',
  prediction:
    'Новий розв’язувач імпульсу на вхідних даних офіційного прогону «випадковий проти періодичного розкладу» (синхронний періодичний розклад, σ = 0, мета «повне утримання» з часткою пропусків ≤ 10⁻³, затримка супротивника d₀, зерно 20261206 + k) дає ту саму мінімальну кількість каналів, що й наявний пул: 57, 108, 209 для k = 250, 500, 1000.',
  params: { k: [250, 500, 1000], officialSeed: 20261206, sigma: 0, target: 1e-3, adversaryLatency: 'd0 = 0,1 с (як в офіційному прогоні)', official: { 250: 57, 500: 108, 1000: 209 } },
  run: (_seed, log) => {
    const p = sharedControl.params as { k: number[]; officialSeed: number; official: Record<string, number> };
    const delta = deltaMin(REF.m, 0, REF.lambda);
    const w = delta - CAL.d0;
    const rows = p.k.map((k) => {
      const s = p.officialSeed + k;
      const horizon = Math.max(20, Math.ceil(200000 / k)) * HOUR;
      const old = minPool({ schedule: 'periodic-sync', k, lambda: REF.lambda, window: w, t1: t1(REF.m), sigma: 0, jStar: CAL.jStar, policy: 'edf', goal: 'full', target: 1e-3, horizon, seed: s });
      // PoolServer draws X from Rng(seed ^ 0x5bd1e995) in submission order; the pulse path uses the same stream.
      const neu = minShared({ k, sigma: 0, window: w, t1: t1(REF.m), speed: 1, jStar: CAL.jStar, lambda: REF.lambda, goal: 'full', target: 1e-3, pulses: horizon / HOUR, seed: (s ^ 0x5bd1e995) >>> 0 });
      const row = { k, official: p.official[String(k)], poolServer: old.channels, pulseServer: neu.devices, poolMissRate: old.missRate, pulseMissRate: neu.missRate, identical: old.channels === neu.devices && Math.abs(old.missRate - neu.missRate) < 1e-12 };
      log(`k=${k}: official=${row.official} pool=${row.poolServer} pulse=${row.pulseServer}`);
      return row;
    });
    const verdict = rows.every((r) => r.identical && r.pulseServer === r.official) ? 'confirmed' : 'falsified';
    return { rows, verdict };
  },
};

// ------------------------------------------------------------------------------------------------
// 1. shared-vs-independent (spec 2.1)
export const sharedVsIndependent: Experiment = {
  slug: 'shared-vs-independent',
  title: 'Спільна проти незалежної перевірки: потрібна одночасна потужність супротивника',
  result: 'Результат 1',
  prediction:
    'За спільної перевірки повне утримання k ідентичностей потребує ≈ k/η каналів (σ = 1: рівно ⌈(1 − ε_max)·k/η⌉ за допустимої частки пропусків ε_max і ⌈k/η⌉ без пропусків), виживання — ⌈k/(j*·η)⌉; за незалежного розкладу — ≈ k·a_h. Відношення потреб зростає з k до 1/(λ·t₁·η): ≈ 170 для σ = 0 і ≈ 858 для σ = 1. Спростування: відношення < 10 за k ≥ 1000 або для σ = 1 розбіжність із точною формулою.',
  params: {
    sigma: [0, 1],
    kShared: [250, 500, 1000, 2000, 4000, 8000, 16000, 32000, 64000, 100000],
    kIndependent: [250, 500, 1000, 2000, 4000, 8000, 16000],
    window: 'Δ_min(22, σ): 21,13 с для σ = 0; 6,194 с для σ = 1',
    adversaryLatency: 0,
    goals: { full: 'частка пропусків ≤ ε_max = 1,045·10⁻²', fullStrict: 'жодного пропуску (лише спільні розклади)', survive: 'жодного вилучення за горизонт; спільні розклади — першими відповідають ідентичності, найближчі до вилучення; незалежний — менше з політик EDF і сірої зони' },
    pulses: 'max(20, ⌈200000/k⌉) імпульсів (або годин для незалежного розкладу)',
    migration: 'σ = 1: основний варіант — супротивник переносить стан послідовного обчислення між каналами (правило McNaughton), η = Δ·r/t₁ без округлення; додатковий рядок — без перенесення, η = ⌊Δ·r/t₁⌋',
    sharedPeriodic: 'спільний періодичний розклад розв’язується тим самим кодом з іншим зерном: моменти імпульсів не впливають на мінімальний пул, поки вікна не перекриваються (Δ ≪ 1/λ)',
  },
  run: (seed, log) => {
    const p = sharedVsIndependent.params as { sigma: (0 | 1)[]; kShared: number[]; kIndependent: number[] };
    const rows: Record<string, unknown>[] = [];
    for (const sigma of p.sigma) {
      const delta = deltaMin(REF.m, sigma, REF.lambda);
      const eta = etaOf(sigma, delta, 1, REF.m);
      const t = t1(REF.m);
      const variants = sigma === 1 ? [true, false] : [false];
      for (const k of p.kShared) {
        for (const kind of ['shared-random', 'shared-periodic'] as const) {
          for (const migrate of variants) {
            const s = seed + k + (kind === 'shared-periodic' ? 7919 : 0);
            const base = { k, sigma, window: delta, t1: t, speed: 1, migrate, jStar: CAL.jStar, lambda: REF.lambda, pulses: pulsesFor(k), seed: s };
            const full = minShared({ ...base, goal: 'full', target: EPS });
            const strict = minShared({ ...base, goal: 'full', target: 0 });
            const survive = minShared({ ...base, goal: 'survive', target: 0 });
            const e = etaOf(sigma, delta, 1, REF.m, 0, migrate);
            const nOf = (M: number): number => Math.min(k, tokensSigma1(M, delta, 1, REF.m, migrate));
            const exact = sigma === 1
              ? { full: smallestM((n) => n >= (1 - EPS) * k - 1e-9, nOf), fullStrict: smallestM((n) => n >= k, nOf), survive: smallestM((n) => n * CAL.jStar >= k, nOf) }
              : null;
            rows.push({ schedule: kind, sigma, migrate: sigma === 1 ? migrate : null, k, eta: e, predicted: { full: k / e, survive: k / (CAL.jStar * e) }, exact, full, fullStrict: strict, survive });
            log(`σ=${sigma}${sigma === 1 ? (migrate ? ' mig' : ' nomig') : ''} k=${k} ${kind}: full=${full.devices} strict=${strict.devices} survive=${survive.devices}`);
          }
        }
      }
      for (const k of p.kIndependent) {
        const horizon = pulsesFor(k) * HOUR;
        const common = { schedule: 'random' as const, k, lambda: REF.lambda, window: delta, t1: t, sigma, jStar: CAL.jStar, horizon, seed: seed + k };
        const full = minPool({ ...common, goal: 'full', policy: 'edf', target: EPS });
        const sg = minPool({ ...common, goal: 'survive', policy: 'grey', target: 0 });
        const se = minPool({ ...common, goal: 'survive', policy: 'edf', target: 0 });
        const survive = sg.channels <= se.channels ? { ...sg, policy: 'grey' } : { ...se, policy: 'edf' };
        rows.push({ schedule: 'independent', sigma, k, meanLoad: k * REF.lambda * t, full, survive, surviveGrey: sg.channels, surviveEdf: se.channels });
        log(`σ=${sigma} k=${k} independent: full=${full.channels} survive=${survive.channels}`);
      }
    }
    // verdicts
    const ratios: { sigma: number; k: number; full: number; survive: number }[] = [];
    for (const sigma of p.sigma) {
      for (const k of p.kIndependent) {
        const ind = rows.find((r) => r.schedule === 'independent' && r.sigma === sigma && r.k === k) as any;
        const sh = rows.find((r) => r.schedule === 'shared-random' && r.sigma === sigma && r.k === k && (sigma === 0 || r.migrate === true)) as any;
        ratios.push({ sigma, k, full: sh.full.devices / ind.full.channels, survive: sh.survive.devices / ind.survive.channels });
      }
    }
    const ratioOk = ratios.filter((r) => r.k >= 1000).every((r) => r.full >= 10);
    const exactRows = rows.filter((r) => r.sigma === 1 && r.exact) as any[];
    const exactMismatches = exactRows
      .flatMap((r) => [
        { k: r.k, schedule: r.schedule, migrate: r.migrate, goal: 'full', measured: r.full.devices, formula: r.exact.full },
        { k: r.k, schedule: r.schedule, migrate: r.migrate, goal: 'fullStrict', measured: r.fullStrict.devices, formula: r.exact.fullStrict },
        { k: r.k, schedule: r.schedule, migrate: r.migrate, goal: 'survive', measured: r.survive.devices, formula: r.exact.survive },
      ])
      .filter((x) => x.measured !== x.formula);
    const asymptote = { sigma0: 1 / (REF.lambda * t1(REF.m) * etaOf(0, deltaMin(REF.m, 0, REF.lambda), 1, REF.m)), sigma1: 1 / (REF.lambda * t1(REF.m) * etaOf(1, deltaMin(REF.m, 1, REF.lambda), 1, REF.m)) };
    return { epsMax: EPS, asymptote, rows, ratios, exactMismatches, verdict: { ratio: ratioOk ? 'confirmed' : 'falsified', exactSigma1: exactMismatches.length === 0 ? 'confirmed' : 'falsified' } };
  },
};

// ------------------------------------------------------------------------------------------------
// 2. hardware-advantage (spec 2.2)
// One device of speed r; the scope has many identities whose verifiers receive the pulse at
// v ~ U[0, t_skew] (sorted order statistics generated directly); the adversary receives it at 0.
const measureEta = (sigma: 0 | 1, m: number, r: number, tSkew: number, delta: number, pulses: number, rng: Rng, devices = 1, migrate = true) => {
  const t = t1(m);
  const raw = ((delta + tSkew) * r) / t;
  // predicted total per pulse for M devices: σ = 0 mean M·η; σ = 1 ⌊M·η⌋ with migration, M·⌊η⌋ without
  const formula = sigma === 0 ? devices * raw : migrate ? Math.floor(devices * raw + 1e-9) : devices * Math.floor(raw + 1e-9);
  const jobs = sigma === 1 ? Math.max(4096, 8 * Math.ceil(formula + 2)) : Math.max(2000, Math.ceil(20 * (formula + 10)));
  const server = new PulseServer(devices, r, sigma, t, migrate);
  const dl = new Float64Array(jobs);
  let sum = 0;
  let sum2 = 0;
  let max = 0;
  let min = Infinity;
  for (let p = 0; p < pulses; p++) {
    if (tSkew > 0) {
      // order statistics of `jobs` uniforms via normalised exponential spacings (Rényi)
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
    if (n < min) min = n;
  }
  const mean = sum / pulses;
  const sd = Math.sqrt(Math.max(0, sum2 / pulses - mean * mean));
  const se = sd / Math.sqrt(pulses);
  const tot = sigma === 1 ? (migrate ? devices * raw : raw) : raw;
  const nearBoundary = sigma === 1 && Math.abs(tot - Math.round(tot)) < 1e-9;
  const pass = sigma === 1 ? max === formula || nearBoundary : Math.abs(mean - formula) <= 3 * se;
  return { sigma, m, r, tSkew, devices, migrate: sigma === 1 ? migrate : null, delta, t1: t, etaPerDevice: raw, formula, mean, sd, se, max, min, pulses, jobs, nearBoundary, pass };
};

export const hardwareAdvantage: Experiment = {
  slug: 'hardware-advantage',
  title: 'Коефіцієнт переваги супротивника η залежно від швидкості обладнання, складності і розкиду імпульсу',
  result: 'Результат 1',
  prediction:
    'σ = 1: найбільша кількість токенів, яку M пристроїв швидкості r проводять через імпульс, дорівнює ⌊M·(Δ + t_skew)·r/t₁⌋ за перенесення стану між пристроями і M·⌊(Δ + t_skew)·r/t₁⌋ без нього; σ = 0: середня кількість розв’язань за імпульс у межах трьох стандартних похибок від (Δ + t_skew)·r/t₁. Зі зростанням m η прямує до ⌊r⌋ (σ = 1) і до r·ln(1/ε_max) (σ = 0).',
  params: { sigma: [0, 1], r: [1, 2, 4, 8, 16, 28], m: [18, 20, 22, 24], tSkew: [0, 1, 2], devicesSigma1: [1, 10], migrationSigma1: [true, false], window: 'Δ_min(m, σ)', pulses: { sigma0: 2000, sigma1: 200 } },
  run: (seed, log) => {
    const p = hardwareAdvantage.params as { sigma: (0 | 1)[]; r: number[]; m: number[]; tSkew: number[]; pulses: { sigma0: number; sigma1: number } };
    const rows = [];
    let i = 0;
    for (const sigma of p.sigma) {
      for (const m of p.m) {
        const delta = deltaMin(m, sigma, REF.lambda);
        for (const r of p.r) {
          for (const ts of p.tSkew) {
            const combos = sigma === 1 ? [1, 10].flatMap((M) => [true, false].map((mig) => [M, mig] as const)) : [[1, true] as const];
            for (const [M, mig] of combos) {
              const row = measureEta(sigma, m, r, ts, delta, sigma === 0 ? p.pulses.sigma0 : p.pulses.sigma1, new Rng((seed + 1000 * i++) >>> 0), M, mig);
              rows.push(row);
              if (!row.pass) log(`MISMATCH σ=${sigma} m=${m} r=${r} ts=${ts} M=${M} mig=${mig}: formula=${row.formula} mean=${row.mean} max=${row.max}`);
            }
          }
        }
        log(`σ=${sigma} m=${m} done`);
      }
    }
    const limits = { sigma1: 'floor(r)', sigma0: { lnInvEps: Math.log(1 / EPS) } };
    const fails = rows.filter((r) => !r.pass);
    return { rows, limits, fails: fails.length, boundaryPoints: rows.filter((r) => r.nearBoundary).length, verdict: fails.length === 0 ? 'confirmed' : 'falsified' };
  },
};

// ------------------------------------------------------------------------------------------------
// 3. quota-rotation (spec 2.3)
export interface StrategySpec {
  name: string;
  strategy: Strategy;
  sybils: (etaM: number) => number;
}

export const STRATEGIES: StrategySpec[] = [
  { name: 'fixed-set', strategy: 'focus', sybils: (e) => Math.max(1, Math.floor(e + 1e-9)) },
  { name: 'rotation-grey', strategy: 'grey', sybils: (e) => Math.max(1, Math.floor(CAL.jStar * e + 1e-9)) },
  { name: 'split-max', strategy: 'random', sybils: (e) => Math.min(100000, Math.ceil(100 * e)) },
  { name: 'naive-all', strategy: 'focus', sybils: (e) => Math.ceil(10 * e) },
  { name: 'eviction-reentry', strategy: 'rotate', sybils: (e) => Math.ceil(10 * e) },
];

export const quotaRotation: Experiment = {
  slug: 'quota-rotation',
  title: 'Ротація ідентичностей, «сіра зона» і квота впливу за спільної перевірки',
  result: 'Результат 1',
  prediction:
    'Жодна стратегія супротивника не отримує за імпульс більше прийнятих токенів, ніж дозволяють його канали: σ = 1 — не більше η·M у кожному імпульсі; σ = 0 — у середньому не більше 1,05·η·M, а найбільше за горизонт не перевищує квантиля розподілу Пуассона(η·M) рівня 0,999^(1/n) (n — кількість імпульсів). Присутність може сягати j*·η·M і більше (за вільного входу), але квота — ні.',
  params: {
    M: [10, 20, 50, 100],
    sigma: [0, 1],
    honest: 1000,
    strategies: STRATEGIES.map((s) => ({ name: s.name, order: s.strategy, sybils: s.name === 'fixed-set' ? '⌊η·M⌋' : s.name === 'rotation-grey' ? '⌊j*·η·M⌋' : s.name === 'split-max' ? 'min(10⁵, ⌈100·η·M⌉)' : '⌈10·η·M⌉' })),
    entry: 'вільний: вилучена ідентичність одразу замінюється новою з нульовою квотою',
    horizonDays: 30,
    tMatHours: 24,
    deviation: 'межу для найбільшого A_t взято на рівні 0,999^(1/n), бо найбільше з n незалежних значень перевищує квантиль 0,999 з імовірністю 1 − 0,999^n ≈ 0,51 за n = 720',
  },
  run: (seed, log) => {
    const p = quotaRotation.params as { M: number[]; sigma: (0 | 1)[] };
    const rows = [];
    for (const sigma of p.sigma) {
      const delta = deltaMin(REF.m, sigma, REF.lambda);
      const eta = etaOf(sigma, delta, 1, REF.m);
      for (const M of p.M) {
        const etaM = eta * M;
        for (const st of STRATEGIES) {
          const S = st.sybils(etaM);
          const res = new Scope(scopeBase(seed + M, { sigma, window: delta, devices: M, sybils: S, strategy: st.strategy })).run();
          const ps = res.pulses.filter((x) => x.time >= res.cfg.tMat);
          const A = ps.map((x) => x.advPasses);
          const n = A.length;
          const mean = A.reduce((a, b) => a + b, 0) / n;
          const max = Math.max(...A);
          const qLevel = 0.999 ** (1 / n);
          const maxBound = sigma === 1 ? Math.floor(etaM + 1e-9) : poissonQuantile(etaM, qLevel);
          const pass = sigma === 1 ? max <= maxBound : mean <= 1.05 * etaM && max <= maxBound;
          const sm = summarize(res);
          rows.push({ sigma, M, eta, etaM, strategy: st.name, sybils: S, pulses: n, meanA: mean, maxA: max, maxBound, pass, presenceMean: sm.presenceMean, advAliveMean: sm.advAliveMean, quotaAdvMean: sm.quotaAdvMean, quotaHonestMean: sm.quotaHonestMean, influenceMean: sm.influenceMean, influenceMax: sm.influenceMax, sybilEvictions: res.sybilEvictions, honestMissRate: sm.honestMissRate });
          log(`σ=${sigma} M=${M} ${st.name} S=${S}: meanA=${mean.toFixed(2)} (ηM=${etaM.toFixed(2)}) max=${max}/${maxBound} alive=${sm.advAliveMean.toFixed(0)} infl=${sm.influenceMean.toFixed(4)}`);
        }
      }
    }
    const fails = rows.filter((r) => !r.pass);
    return { rows, fails: fails.length, verdict: fails.length === 0 ? 'confirmed' : 'falsified' };
  },
};

// ------------------------------------------------------------------------------------------------
// 4. honest-majority (spec 2.4)
const P_TARGETS = [0.05, 0.1, 0.2, 0.3, 0.4, 0.5, 0.6, 0.7];
const COMMITTEES = [1, 3, 7, 15, 31];

export const honestMajority: Experiment = {
  slug: 'honest-majority',
  title: 'Поріг чесної більшості: вплив супротивника за чотирьох правил голосування і комітет верифікаторів',
  result: 'Результат 2',
  prediction:
    'За квоти і спільної перевірки середня після розігріву частка впливу супротивника з M каналами не перевищує η·M/(η·M + Q_h) більш ніж на 0,01, де Q_h — реалізована кількість прийнятих чесних токенів за імпульс; за правила «одна ідентичність — один голос» і за квоти з незалежним розкладом частка значно більша за тих самих M. Частота захоплення комітету (більшість — супротивник) лежить у 99-відсотковому інтервалі Клоппера — Пірсона навколо біноміального хвоста Σ_{j > c/2} C(c, j)·p^j·(1 − p)^(c − j) з реалізованою часткою p.',
  params: {
    sigma: [0, 1],
    pTargets: P_TARGETS,
    M: 'round(p/(1 − p)·(1 − ε_max)·k_h/η), η = Δ·r/t₁ (σ = 1 з перенесенням стану)',
    honest: 1000,
    rules: {
      presenceShared: '(а) одна ідентичність — один голос, спільна перевірка: голосує жива ідентичність, що пройшла хоча б одну перевірку; стратегія «сіра зона» на ⌊j*·η·M⌋ ідентичностях',
      presenceIndependent: '(а′) те саме за незалежного розкладу (редакція 2026-12-06), сіра зона, S ∈ {1, 2, 3}·⌈3600·M/t₁⌉, найкраще для супротивника',
      quotaIndependent: '(б) квота за незалежного розкладу, EDF, S ∈ {0,5; 0,75; 0,9}·⌈3600·M/t₁⌉, найкраще для супротивника',
      quotaShared: '(в) квота за спільної перевірки, стратегія naive-all (⌈10·η·M⌉ ідентичностей, фіксований порядок)',
      committee: '(г) (в) плюс комітет c верифікаторів за маяком, рішення більшістю',
    },
    independentM: [1, 2, 5, 10],
    independentHorizonDays: 3,
    committee: COMMITTEES,
    committeeBy: { main: 'квота (один квиток на одиницю квоти, з поверненням)', baseline: 'рівномірно за живими ідентичностями' },
    tAtt: ['Δ + d₀^(q)', '2Δ', '1/λ (до наступного імпульсу)'],
    horizonDays: 30,
    deviation: 'незалежні розклади (а′, б) — для M ∈ {1, 2, 5, 10} і горизонту 3 доби після розігріву: за більших M потрібні сотні тисяч ідентичностей, а частка вже за M = 10 близька до насичення',
  },
  run: (seed, log) => {
    const out: Record<string, unknown>[] = [];
    const captureChecks: Record<string, unknown>[] = [];
    for (const sigma of [0, 1] as const) {
      const delta = deltaMin(REF.m, sigma, REF.lambda);
      const eta = etaOf(sigma, delta, 1, REF.m);
      const t = t1(REF.m);
      const base = (o: Partial<ScopeConfig>) => scopeBase(seed, { sigma, window: delta, ...o });
      for (const p of P_TARGETS) {
        const M = Math.round((p / (1 - p)) * (1 - EPS) * 1000 / eta);
        const etaM = eta * M;
        // (а) presence, shared
        {
          const r = new Scope(base({ devices: M, sybils: Math.max(1, Math.floor(CAL.jStar * etaM + 1e-9)), strategy: 'grey', weighting: 'identity', committeeBy: 'identity' })).run();
          const s = summarize(r);
          out.push({ rule: 'presence-shared', sigma, p, M, eta, influenceMean: s.influenceMean, influenceMax: s.influenceMax, votersMean: s.votersMean, presenceMean: s.presenceMean });
        }
        // (в) quota, shared, no committee
        let honestPerPulse = 0;
        {
          const r = new Scope(base({ devices: M, sybils: Math.ceil(10 * etaM), strategy: 'focus' })).run();
          const s = summarize(r);
          honestPerPulse = s.honestPassesPerRecord;
          const bound = etaM / (etaM + honestPerPulse);
          const boundNominal = etaM / (etaM + (1 - EPS) * 1000);
          out.push({ rule: 'quota-shared', sigma, p, M, eta, influenceMean: s.influenceMean, influenceMax: s.influenceMax, advPassesPerPulse: s.advPassesPerRecord, honestPassesPerPulse: honestPerPulse, bound, boundNominal, pass: s.influenceMean <= bound + 0.01 });
          log(`σ=${sigma} p=${p} M=${M}: quota-shared infl=${s.influenceMean.toFixed(4)} bound=${bound.toFixed(4)}`);
        }
        // (г) committee
        for (const by of ['quota', 'identity'] as const) {
          for (const c of COMMITTEES) {
            const atts = by === 'quota' ? [['Δ+d0q', delta + CAL.d0q99], ['2Δ', 2 * delta], ['1/λ', 'next']] as const : [['Δ+d0q', delta + CAL.d0q99]] as const;
            for (const [attName, tAtt] of atts) {
              const r = new Scope(base({ devices: M, sybils: Math.ceil(10 * etaM), strategy: 'focus', committee: c, committeeBy: by, tAtt: tAtt as number | 'next' })).run();
              const s = summarize(r);
              const ps = r.pulses.filter((x) => x.time >= r.cfg.tMat);
              const checked = ps.reduce((a, x) => a + x.checked, 0);
              const captured = ps.reduce((a, x) => a + x.capturedCommittees, 0);
              const expected = ps.reduce((a, x) => a + x.expectedCaptures, 0);
              const qBar = checked ? expected / checked : 0;
              const [lo, hi] = clopperPearson(captured, checked, 0.01);
              const inCI = qBar >= lo && qBar <= hi;
              const days = (r.cfg.horizon - r.cfg.tMat) / DAY;
              const honestEvPerNodeYear = (r.honestEvictions / 1000) * (365 / (r.cfg.horizon / DAY));
              const row = { rule: 'quota-shared-committee', committeeBy: by, sigma, p, M, eta, c, tAtt: attName, influenceMean: s.influenceMean, influenceMax: s.influenceMax, advPassesPerPulse: s.advPassesPerRecord, advLatePerPulse: s.advLatePerRecord, honestRejectedPerPulse: s.honestRejectedPerRecord, honestEvictions: r.honestEvictions, honestEvictionsPerNodeYear: honestEvPerNodeYear, deltaBudget: CAL.delta, checked, captured, captureRate: checked ? captured / checked : 0, predictedRate: qBar, ci99: [lo, hi], inCI, statDays: days };
              out.push(row);
              if (c >= 3) captureChecks.push({ sigma, p, c, by, tAtt: attName, captured, checked, predictedRate: qBar, inCI });
            }
          }
          log(`σ=${sigma} p=${p} committee by ${by} done`);
        }
      }
      // (а′), (б) independent baselines
      const capPerHour = 3600 / t;
      for (const M of [1, 2, 5, 10]) {
        const ind = (o: Partial<ScopeConfig>) => base({ schedule: 'independent', devices: M, horizon: 3 * DAY, ...o });
        let bestA = { influenceMean: -1 } as any;
        for (const f of [1, 2, 3]) {
          const S = Math.ceil(f * capPerHour * M);
          const s = summarize(new Scope(ind({ sybils: S, strategy: 'grey', weighting: 'identity', committeeBy: 'identity' })).run());
          if (s.influenceMean > bestA.influenceMean) bestA = { ...s, sybils: S };
        }
        out.push({ rule: 'presence-independent', sigma, M, influenceMean: bestA.influenceMean, influenceMax: bestA.influenceMax, sybils: bestA.sybils, votersMean: bestA.votersMean });
        let bestB = { influenceMean: -1 } as any;
        for (const f of [0.5, 0.75, 0.9]) {
          const S = Math.ceil(f * capPerHour * M);
          const s = summarize(new Scope(ind({ sybils: S, strategy: 'focus' })).run());
          if (s.influenceMean > bestB.influenceMean) bestB = { ...s, sybils: S };
        }
        out.push({ rule: 'quota-independent', sigma, M, influenceMean: bestB.influenceMean, influenceMax: bestB.influenceMax, sybils: bestB.sybils, advPassesPerHour: bestB.advPassesPerRecord });
        log(`σ=${sigma} M=${M}: presence-ind=${bestA.influenceMean.toFixed(3)} quota-ind=${bestB.influenceMean.toFixed(3)}`);
      }
    }
    const boundFails = out.filter((r) => r.rule === 'quota-shared' && r.pass === false).length;
    const ciFails = captureChecks.filter((r) => !r.inCI).length;
    return {
      epsMax: EPS,
      rows: out,
      captureChecks,
      verdict: { claim3Bound: boundFails === 0 ? 'confirmed' : 'falsified', committeeBinomial: ciFails === 0 ? 'confirmed' : 'falsified' },
      boundFails,
      ciFails,
    };
  },
};

// ------------------------------------------------------------------------------------------------
// 5. rental-on-demand (spec 2.5)
export const rentalOnDemand: Experiment = {
  slug: 'rental-on-demand',
  title: 'Оренда потужності на вимогу проти постійного утримання за спільної перевірки',
  result: 'Результат 2',
  prediction:
    'За спільного періодичного розкладу з відомим моментом оренда коштує частку ≈ λ·max(g, Δ + t_boot) від утримання. За спільного випадкового розкладу оренда неможлива, якщо t_boot + t₁/r > Δ (σ = 1) або t_boot ≥ Δ (σ = 0), і вартість дорівнює утриманню; виграш від непередбачуваності G = вартість за випадкового / вартість за періодичного ≈ 1/(λ·(Δ + t_boot)). Спростування: G < 2 за t_boot ≥ Δ.',
  params: { k: 4000, sigma: [0, 1], tBoot: [0, 1, 2, 5, 10, 20, 40, 60, 300], billingGranularity: [1, 60], goal: 'повне утримання: частка пропусків ≤ ε_max', pC: CAL.pC, migrationSigma1: true },
  run: (seed, log) => {
    const p = rentalOnDemand.params as { k: number; sigma: (0 | 1)[]; tBoot: number[]; billingGranularity: number[] };
    const rows = [];
    const t = t1(REF.m);
    for (const sigma of p.sigma) {
      const delta = deltaMin(REF.m, sigma, REF.lambda);
      const base = { k: p.k, sigma, t1: t, speed: 1, migrate: true, jStar: CAL.jStar, lambda: REF.lambda, pulses: pulsesFor(p.k), seed: seed + p.k, goal: 'full' as const, target: EPS };
      const perm = minShared({ ...base, window: delta });
      const holdPerDay = perm.devices * DAY * CAL.pC;
      for (const tb of p.tBoot) {
        const room = delta - tb;
        const feasible = sigma === 0 ? room > 0 : room >= t - 1e-12;
        const od = feasible ? minShared({ ...base, window: room }) : null;
        for (const g of p.billingGranularity) {
          const bill = (d: number): number => Math.ceil(d / g - 1e-12) * g;
          const periodicRent = REF.lambda * DAY * perm.devices * bill(tb + delta) * CAL.pC;
          const randomRent = od ? REF.lambda * DAY * od.devices * bill(delta) * CAL.pC : null;
          const costPeriodic = Math.min(holdPerDay, periodicRent);
          const costRandom = randomRent === null ? holdPerDay : Math.min(holdPerDay, randomRent);
          const G = costRandom / costPeriodic;
          const predictedG = 1 / (REF.lambda * (delta + tb));
          const predictedRatioPeriodic = REF.lambda * Math.max(g, delta + tb);
          rows.push({ sigma, tBoot: tb, g, delta, permDevices: perm.devices, onDemandDevices: od ? od.devices : null, rentalFeasibleRandom: feasible, holdPerDay, periodicRent, randomRent, costPeriodic, costRandom, G, predictedG, rentToHoldPeriodic: periodicRent / holdPerDay, predictedRatioPeriodic, falsifies: tb >= delta && G < 2 });
          log(`σ=${sigma} tBoot=${tb} g=${g}: perm=${perm.devices} od=${od ? od.devices : '—'} G=${G.toFixed(2)} (pred ${predictedG.toFixed(1)})`);
        }
      }
    }
    const fails = rows.filter((r) => r.falsifies).length;
    return { rows, fails, verdict: fails === 0 ? 'confirmed' : 'falsified' };
  },
};
