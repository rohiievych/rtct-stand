// Result 1: random vs periodic schedule and the ablation of the four properties.

import { CAL, REF, t1, deltaMin, epsMax, pFpBound, latencyScale, pMin } from '../params.ts';
import { Rng } from '../rng.ts';
import { minPool, type Goal } from '../minpool.ts';
import type { ScheduleKind } from '../schedule.ts';
import type { Policy } from '../pool.ts';
import type { Experiment } from './types.ts';

const HOUR = 3600;

// Adversary's effective window: Delta minus its own minimal network latency d0 (favours the adversary).
const advWindow = (delta: number): number => delta - CAL.d0;

// Both adversary goals at one grid point.
const measure = (
  schedule: ScheduleKind,
  k: number,
  sigma: number,
  delta: number,
  m: number,
  horizon: number,
  seed: number,
) => {
  const common = { schedule, k, lambda: REF.lambda, window: advWindow(delta), t1: t1(m), sigma, jStar: CAL.jStar, horizon, seed };
  const run = (goal: Goal, policy: Policy, target: number) => minPool({ ...common, goal, policy, target });
  const full = run('full', 'edf', 1e-3);
  // reported survival pool: the cheaper of the two policy families (base 9.2)
  const sg = run('survive', 'grey', 0.01);
  const se = run('survive', 'edf', 0.01);
  const survive = { ...(sg.channels <= se.channels ? sg : se), policy: sg.channels <= se.channels ? 'grey' : 'edf', greyChannels: sg.channels, edfChannels: se.channels };
  return { schedule, k, sigma, delta, m, meanLoad: k * REF.lambda * t1(m), full, survive };
};

// Horizon long enough for a stable estimate at small k: at least 20 periods and 200k challenges.
const horizonFor = (k: number): number => Math.max(20, Math.ceil(200000 / k)) * HOUR;

export const scheduleComparison: Experiment = {
  slug: 'schedule-comparison',
  title: 'Випадковий проти рознесеного періодичного розкладу за однакової інтенсивності',
  result: 'Результат 1',
  prediction:
    'За однакової середньої інтенсивності випадковий розклад вимагає більшої мінімальної кількості каналів, ніж рознесений періодичний; середня вимога для обох однакова (k·a_h).',
  params: {
    k: [250, 500, 1000, 2000, 4000, 8000, 16000],
    sigma: [0, 0.5, 1],
    window: 'Delta_min(m*, sigma) за (2.10)',
    m: REF.m,
    goals: { full: 'частка пропусків ≤ 1e-3, політика EDF', survive: 'вилучень ≤ 0,01 на ідентичність за 20 год, мінімум за політиками EDF і сірої зони' },
    syncControl: 'періодичний синхронний розклад для σ = 0 і k ≤ 1000 як негативний контроль',
  },
  run: (seed, log) => {
    const rows = [];
    const p = scheduleComparison.params as { k: number[]; sigma: number[] };
    for (const sigma of p.sigma) {
      const delta = deltaMin(REF.m, sigma, REF.lambda);
      for (const k of p.k) {
        const kinds: ScheduleKind[] = sigma === 0 && k <= 1000 ? ['random', 'periodic', 'periodic-sync'] : ['random', 'periodic'];
        for (const kind of kinds) {
          const r = measure(kind, k, sigma, delta, REF.m, horizonFor(k), seed + k);
          rows.push(r);
          log(`sigma=${sigma} k=${k} ${kind}: full=${r.full.channels} survive=${r.survive.channels}`);
        }
      }
    }
    return { rows };
  },
};

export const deadlineAblation: Experiment = {
  slug: 'deadline-ablation',
  title: 'Вимкнення жорсткого строку: збільшення вікна відповіді',
  result: 'Результат 1',
  prediction:
    'Зі збільшенням вікна потрібна кількість каналів спадає до середнього навантаження, а перевага випадкового розкладу зникає (відношення прямує до 1).',
  params: { k: 4000, sigma: [0, 1], multipliers: [1, 2, 5, 10, 25, 100], m: REF.m },
  run: (seed, log) => {
    const rows = [];
    const p = deadlineAblation.params as { k: number; sigma: number[]; multipliers: number[] };
    for (const sigma of p.sigma) {
      const base = deltaMin(REF.m, sigma, REF.lambda);
      for (const mult of p.multipliers) {
        for (const kind of ['random', 'periodic'] as const) {
          const r = measure(kind, p.k, sigma, base * mult, REF.m, horizonFor(p.k), seed);
          rows.push({ ...r, multiplier: mult });
          log(`sigma=${sigma} x${mult} ${kind}: full=${r.full.channels} survive=${r.survive.channels}`);
        }
      }
    }
    return { rows };
  },
};

export const complexityAblation: Experiment = {
  slug: 'complexity-ablation',
  title: 'Вимкнення повторюваних витрат: зменшення складності завдання',
  result: 'Результат 1',
  prediction:
    'Зі зменшенням складності потрібна кількість каналів спадає до одного: один канал обслуговує всі ідентичності, попри випадковий розклад і жорсткий строк.',
  params: { k: 4000, sigma: [0, 1], m: [6, 8, 10, 12, 14, 16, 18, 20, 22], window: 'Delta_min(m, sigma)' },
  run: (seed, log) => {
    const rows = [];
    const p = complexityAblation.params as { k: number; sigma: number[]; m: number[] };
    for (const sigma of p.sigma) {
      for (const m of p.m) {
        const delta = deltaMin(m, sigma, REF.lambda);
        for (const kind of ['random', 'periodic'] as const) {
          const r = measure(kind, p.k, sigma, delta, m, horizonFor(p.k), seed);
          rows.push(r);
          log(`sigma=${sigma} m=${m} ${kind}: full=${r.full.channels}`);
        }
      }
    }
    return { rows };
  },
};

// Honest node response: R = d0 + Gamma tail + t1(m) [sigma + (1 - sigma) X] on the slowest admissible node.
export const falsePositives: Experiment = {
  slug: 'false-positives',
  title: 'Хибні відхилення чесних вузлів і вимкнення локального відліку часу',
  result: 'Результат 1',
  prediction:
    'За опорного вікна виміряна частка хибних відхилень не перевищує бюджету ε_max і оцінки (2.13); за локального відліку зсув годинників на неї не впливає, за спільного годинника бюджет вичерпується за певного зсуву.',
  params: {
    samples: 2000000,
    latency: 'd0 + Erlang(форма 2, масштаб з умови q99 = 2 с)',
    sigma: [0, 0.5],
    windowMultipliers: [0.6, 0.8, 1, 1.2, 1.4],
    clockOffsetSeconds: [0, 0.5, 1, 1.5, 2, 3, 4, 6, 8],
    offsetModel: 'зсув пари «верифікатор — вузол» рівномірний на [−θ, θ] (ПРИПУЩЕНО)',
    driftPpm: 100,
  },
  run: (seed) => {
    const rng = new Rng(seed);
    const n = 2000000;
    const scale = latencyScale();
    const eps = epsMax(REF.lambda);
    const out: Record<string, unknown>[] = [];
    const p = falsePositives.params as { sigma: number[]; windowMultipliers: number[]; clockOffsetSeconds: number[]; driftPpm: number };
    for (const sigma of p.sigma) {
      const r = rng.fork(Math.round(sigma * 10));
      const t = t1(REF.m);
      const resp = new Float64Array(n);
      for (let i = 0; i < n; i++) resp[i] = CAL.d0 + r.erlang(CAL.latencyShape, scale) + t * (sigma + (1 - sigma) * r.exp());
      const offsets = new Float64Array(n);
      for (let i = 0; i < n; i++) offsets[i] = 2 * r.uniform() - 1;
      const delta = deltaMin(REF.m, sigma, REF.lambda);
      const frac = (pred: (i: number) => boolean): number => {
        let c = 0;
        for (let i = 0; i < n; i++) if (pred(i)) c++;
        return c / n;
      };
      const windows = p.windowMultipliers.map((mult) => {
        const w = delta * mult;
        return {
          multiplier: mult,
          window: w,
          measured: frac((i) => resp[i] > w),
          boundDeterministicLatency: sigma === 0 ? pFpBound(w, REF.m) : null,
        };
      });
      const drift = p.driftPpm * 1e-6;
      const localWithDrift = frac((i) => resp[i] * (1 + drift) > delta);
      const shared = p.clockOffsetSeconds.map((theta) => ({
        theta,
        measured: frac((i) => resp[i] + theta * offsets[i] > delta),
      }));
      out.push({ sigma, window: delta, epsMax: eps, windows, localWithDrift, shared });
    }
    return { latencyScale: scale, bySigma: out };
  },
};

// Condition (2.15): unpredictability pays only while Delta < t_boot + t_solve.
// Cost rate of holding k identities, channel-seconds per second, for two adversary options:
//   always-on pool of M_full channels (measured), or on-demand rental per challenge after it arrives:
//   P channels booted in t_boot and billed while held; feasible iff t_boot + sigma t1 < window.
export const bootDelay: Experiment = {
  slug: 'boot-delay',
  title: 'Умова виграшу від непередбачуваності: затримка піднімання орендованої потужності',
  result: 'Результат 1',
  prediction:
    'Перевага випадкового розкладу за вартістю існує лише тоді, коли затримка піднімання перевищує вікно за вирахуванням послідовної частини розв’язання (2.15); залежність має пороговий характер.',
  params: { k: 4000, sigma: [0, 1], tBoot: [0, 1, 2, 4, 6, 8, 10, 12, 15, 18, 20, 25, 30, 45, 60], missTarget: 1e-3 },
  run: (seed, log) => {
    const p = bootDelay.params as { k: number; sigma: number[]; tBoot: number[]; missTarget: number };
    const rows = [];
    for (const sigma of p.sigma) {
      const delta = deltaMin(REF.m, sigma, REF.lambda);
      const w = advWindow(delta);
      const rnd = measure('random', p.k, sigma, delta, REF.m, horizonFor(p.k), seed);
      const per = measure('periodic', p.k, sigma, delta, REF.m, horizonFor(p.k), seed);
      const t = t1(REF.m);
      const xq = Math.log(1 / p.missTarget);
      for (const tb of p.tBoot) {
        const room = w - tb - sigma * t;
        // channels per challenge so that the parallel phase finishes in the remaining room w.p. 1 - missTarget
        const P = room > 0 ? (sigma >= 1 ? 1 : ((1 - sigma) * t * xq) / room) : Number.POSITIVE_INFINITY;
        // expected billed channel-seconds per challenge: P channels held during boot and the sequential
        // phase, plus the parallel work itself
        const perChallenge = Number.isFinite(P) ? P * (tb + sigma * t) + (1 - sigma) * t : Number.POSITIVE_INFINITY;
        const onDemandRate = p.k * REF.lambda * perChallenge;
        const randomCost = Math.min(rnd.full.channels, onDemandRate);
        // Periodic: moments are known in advance, so capacity is booted ahead and billed only for the
        // work itself (k lambda t1 = mean load), or kept always on, whichever is cheaper.
        const periodicCost = Math.min(per.full.channels, p.k * REF.lambda * t);
        rows.push({ sigma, tBoot: tb, onDemandRate: Number.isFinite(onDemandRate) ? onDemandRate : null, alwaysOnRandom: rnd.full.channels, randomCost, periodicCost, ratio: randomCost / periodicCost });
        log(`sigma=${sigma} tBoot=${tb}: ratio=${(randomCost / periodicCost).toFixed(3)}`);
      }
    }
    return { rows, pMinAtReference: pMin(REF.m, deltaMin(REF.m, 0, REF.lambda), 0) };
  },
};
