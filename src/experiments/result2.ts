// Result 2: adversary capacity vs k with the break near k_crit; cost split into computation and entry.

import { CAL, REF, t1, deltaMin, aH, kCrit, sqrtStaffing, tEvict, kSust, SECONDS_PER_DAY } from '../params.ts';
import { Rng } from '../rng.ts';
import { minPool } from '../minpool.ts';
import type { Experiment } from './types.ts';

const HOUR = 3600;

export const capacityScaling: Experiment = {
  slug: 'capacity-scaling',
  title: 'Потрібна кількість каналів залежно від кількості ідентичностей і точка зламу',
  result: 'Результат 2',
  prediction:
    'Потрібна кількість каналів зростає повільно, доки k менше за k_crit = 1/a_h, і лінійно з нахилом a_h після нього; відношення потужностей сторін ≈ k·a_h, а не k.',
  params: {
    k: [25, 50, 100, 200, 400, 600, 858, 1200, 1600, 2400, 3200, 4800, 6400, 9600, 12800, 19200, 25600, 38400, 51200],
    sigma: 0,
    m: REF.m,
    schedule: 'random',
    goal: 'частка пропусків ≤ 1e-3, EDF',
    zBeta: [1.64, 3.09],
  },
  run: (seed, log) => {
    const p = capacityScaling.params as { k: number[]; zBeta: number[] };
    const delta = deltaMin(REF.m, 0, REF.lambda);
    const a1 = aH(REF.m, REF.lambda);
    const rows = p.k.map((k) => {
      const horizon = Math.max(20, Math.ceil(400000 / k)) * HOUR;
      const r = minPool({
        schedule: 'random', k, lambda: REF.lambda, window: delta - CAL.d0, t1: t1(REF.m), sigma: 0,
        jStar: CAL.jStar, policy: 'edf', goal: 'full', target: 1e-3, horizon, seed: seed + k,
      });
      log(`k=${k}: M=${r.channels}`);
      const a = k * a1;
      return { k, a, channels: r.channels, meanBusy: r.meanBusy, sqrt: p.zBeta.map((z) => sqrtStaffing(a, z)) };
    });
    // Measured break: last k at which one channel suffices, and the asymptotic slope from the upper third.
    const plateauEnd = Math.max(...rows.filter((r) => r.channels === 1).map((r) => r.k));
    const tail = rows.slice(-4);
    const slope = (tail[tail.length - 1].channels - tail[0].channels) / (tail[tail.length - 1].k - tail[0].k);
    const intercept = tail[0].channels - slope * tail[0].k;
    const kBreak = (1 - intercept) / slope; // where the fitted linear asymptote reaches one channel
    return { aH: a1, kCrit: kCrit(REF.m, REF.lambda), plateauEnd, asymptoticSlope: slope, slopeToAh: slope / a1, intercept, kBreak, rows };
  },
};

// Cost of holding k = 1e6 identities per day: computation (rent + energy, by (3.8) after validation
// against capacity-scaling) and the entry side (k_sust as a function of t_regen, simulated).
export const costDecomposition: Experiment = {
  slug: 'cost-decomposition',
  title: 'Розкладання вартості атаки на обчислювальну складову та складову входу',
  result: 'Результат 2',
  prediction:
    'Обчислювальна складова утримання мільйона ідентичностей мала порівняно з цінністю атаки за будь-якого γ ∈ [1; 10]; стійка кількість ідентичностей визначається часом відновлення ресурсу входу і за t_regen = 0 не скорочується.',
  params: {
    kHold: 1e6,
    gamma: [1, 2, 5, 10],
    zBeta: 1.64,
    pool: 20000,
    tRegenHours: [0, 1, 3, 6, 12, 24, 48, 72],
    horizonDays: 30,
  },
  run: (seed, log) => {
    const p = costDecomposition.params as { kHold: number; gamma: number[]; zBeta: number; pool: number; tRegenHours: number[]; horizonDays: number };
    const a = p.kHold * aH(REF.m, REF.lambda);
    const channels = Math.ceil(sqrtStaffing(a, p.zBeta));
    const energyPerDay = p.kHold * REF.lambda * SECONDS_PER_DAY * 2 ** REF.m * CAL.eOpCpu * CAL.pE;
    const compute = p.gamma.map((g) => {
      const rent = (channels * CAL.pC * SECONDS_PER_DAY) / g;
      return { gamma: g, channels, rentPerDay: rent, energyPerDay, totalPerDay: rent + energyPerDay };
    });
    // Grey-zone variant: answering one of every j* challenges divides the load by j*.
    const greyChannels = Math.ceil(sqrtStaffing(a / CAL.jStar, p.zBeta));
    const grey = { channels: greyChannels, rentPerDay: greyChannels * CAL.pC * SECONDS_PER_DAY, energyPerDay: energyPerDay / CAL.jStar };

    // Entry side: an adversary that does not answer at all. Each identity is evicted after j*
    // consecutive (here: all) missed resident checks, its entry resource is then locked for t_regen,
    // after which it re-enters. Time-average number of live identities over a pool of A resources.
    const rng = new Rng(seed);
    const horizon = p.horizonDays * SECONDS_PER_DAY;
    const sustained = p.tRegenHours.map((h) => {
      const tRegen = h * HOUR;
      const r = rng.fork(h);
      let alive = 0;
      let evictions = 0;
      for (let i = 0; i < p.pool; i++) {
        let t = 0;
        while (t < horizon) {
          let life = 0;
          for (let j = 0; j < CAL.jStar; j++) life += r.exp(REF.lambda);
          alive += Math.min(life, horizon - t);
          t += life;
          if (t < horizon) evictions++;
          t += tRegen;
        }
      }
      const measured = alive / horizon;
      const predicted = kSust(p.pool, tEvict(REF.lambda), tRegen);
      log(`tRegen=${h}h: share=${(measured / p.pool).toFixed(4)} pred=${(predicted / p.pool).toFixed(4)}`);
      return { tRegenHours: h, measuredShare: measured / p.pool, predictedShare: predicted / p.pool, evictionsPerResourcePerDay: evictions / p.pool / p.horizonDays };
    });
    return { meanLoad: a, compute, grey, tEvictHours: tEvict(REF.lambda) / HOUR, sustained };
  },
};
