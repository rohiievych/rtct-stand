// Verification of the stand against independently computable quantities.
// None of the four checks tests the stand against itself.

import { CAL, REF, t1, deltaMin, pFpBound, aH } from '../params.ts';
import { Rng } from '../rng.ts';
import { generateArrivals } from '../schedule.ts';
import { runBatch } from '../pool.ts';
import type { Experiment } from './types.ts';

const TOL = 0.03; // a priori tolerance, relative

export const selfCheck: Experiment = {
  slug: 'self-check',
  title: 'Самоперевірка стенду за незалежно обчислюваними величинами',
  result: 'Стенд',
  prediction: 'Кожна з чотирьох величин відтворюється з відносною похибкою не більш як 3 %.',
  params: { samples: 400000, tolerance: TOL, k: 4000, horizonHours: 40 },
  run: (seed) => {
    const rng = new Rng(seed);
    const n = 400000;
    const lambda = REF.lambda;
    const checks: { name: string; expected: number; measured: number; relError: number; pass: boolean }[] = [];
    const add = (name: string, expected: number, measured: number): void => {
      const relError = Math.abs(measured - expected) / Math.abs(expected);
      checks.push({ name, expected, measured, relError, pass: relError <= TOL });
    };

    // 1. No after-effect of the resident schedule (2.2): P(t > s + u | t > s) = P(t > u)
    {
      const r = rng.fork(1);
      const s = 1 / lambda;
      const u = 1 / lambda;
      let gtS = 0;
      let gtSU = 0;
      let gtU = 0;
      for (let i = 0; i < n; i++) {
        const w = r.exp(lambda);
        if (w > s) gtS++;
        if (w > s + u) gtSU++;
        if (w > u) gtU++;
      }
      add('Відсутність післядії (2.2): умовна проти безумовної ймовірності', gtU / n, gtSU / gtS);
    }

    // 2. Mean solve time, decomposition (2.5), sigma = 0.5, P = 4
    {
      const r = rng.fork(2);
      const sigma = 0.5;
      const P = 4;
      const t = t1(REF.m);
      let sum = 0;
      for (let i = 0; i < n; i++) sum += t * (sigma + ((1 - sigma) * r.exp()) / P);
      add('Середній час розв’язання (2.5), σ = 0,5, P = 4', t * (sigma + (1 - sigma) / P), sum / n);
    }

    // 3. False rejections under deterministic latency at the q99 quantile (2.13)
    {
      const r = rng.fork(3);
      const t = t1(REF.m);
      const window = deltaMin(REF.m, 0, lambda);
      let late = 0;
      for (let i = 0; i < n; i++) if (CAL.d0q99 + t * r.exp() > window) late++;
      add('Частка хибних відхилень за детермінованої затримки (2.13)', pFpBound(window, REF.m), late / n);
    }

    // 4. Identity: mean busy channels = k * a_h for both schedules (work volume does not depend on schedule)
    for (const kind of ['random', 'periodic'] as const) {
      const k = 4000;
      const horizon = 40 * 3600;
      const arrivals = generateArrivals(kind, k, lambda, horizon, rng.fork(kind === 'random' ? 4 : 5));
      const res = runBatch(arrivals, {
        channels: 1000,
        window: deltaMin(REF.m, 0, lambda),
        t1: t1(REF.m),
        sigma: 0,
        jStar: CAL.jStar,
        policy: 'edf',
        rng: rng.fork(6),
        identities: k,
      });
      add(
        `Тотожність середньої вимоги k·a_h, розклад ${kind === 'random' ? 'випадковий' : 'періодичний'}`,
        k * aH(REF.m, lambda),
        res.busyChannelSeconds / horizon,
      );
    }
    return { checks, allPass: checks.every((c) => c.pass) };
  },
};
