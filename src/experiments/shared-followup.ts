// Follow-up runs of the shared-check series requested by the dissertation thread (2026-12-10 01:57 UTC) to
// close the experiment gaps of points 5.5.4 and 5.5.5:
//   hold-rent-handoff  holding and renting with handoff of the sequential state (σ = 1)
//   committee-large    verifier committees of 39, 63 and 161 members, both quota rules, two windows

import { CAL, REF, t1, deltaMin, epsMax } from '../params.ts';
import { minShared } from '../shared/minshared.ts';
import { planPulse, checkPlan } from '../shared/handoff.ts';
import { honestMissProb, windowForMiss } from '../shared/honest-miss.ts';
import { Scope, summarize } from '../shared/scope.ts';
import { poissonInterval } from '../shared/stats.ts';
import { etaOf, scopeBase } from './shared.ts';
import type { Experiment } from './types.ts';

const DAY = 86400;
const YEAR = 365 * DAY;
const EPS = epsMax(REF.lambda);

// ------------------------------------------------------------------------------------------------
// hold-rent-handoff
const HANDOFF_TBOOT = [2.5, 3, 4, 5, 6];

export const holdRentHandoff: Experiment = {
  slug: 'hold-rent-handoff',
  title: 'Утримання й оренда з передаванням стану послідовного обчислення за спільної перевірки',
  result: 'Результат 2',
  prediction:
    'За σ = 1, k = 4000, кроку тарифікації 1 с і t_boot ∈ {2,5; 3; 4; 5; 6} с супротивник, що починає ланцюжки на утримуваних каналах і о t_boot передає їхній стан орендованим, утримує частку η·(1 − (Δ − t₁)/t_boot) каналів від чистого утримання: 0,89 за 5 с, 0,49 за 3 с. Виграш від непередбачуваності за 5 с близько 266 проти 300 без передавання. Спростування: виміряна частка відрізняється від передбаченої більш ніж на 5 %.',
  params: {
    k: 4000,
    sigma: 1,
    tBoot: HANDOFF_TBOOT,
    billingGranularity: 1,
    goal: 'повне утримання: частка пропусків ≤ ε_max',
    migrate: true,
    tSkew: 0,
    strategy: 'утримувані канали від моменту імпульсу виконують для кожного ланцюжка t₁ − (Δ − t_boot) роботи за правилом Макнотона; о t_boot кожен незавершений ланцюжок продовжується на власному пристрої (звільненому утримуваному або орендованому) до Δ',
    check: 'розклад будується явно і перевіряється: пристрій не виконує двох частин одночасно, ланцюжок не виконується на двох пристроях одночасно, орендований пристрій працює лише після t_boot, ланцюжок завершено, якщо вся робота t₁ виконана до Δ; кількість утримуваних каналів — найменша, за якої перевірений розклад дає частку пропусків ≤ ε_max',
    lowerBound: 'аналітична, не вимірюється: кожен ланцюжок потребує до t_boot щонайменше t₁ − (Δ − t_boot) роботи, яку можуть виконати лише утримувані канали',
    baseline: 'чисте утримання — мінімальний пул прогону rental-on-demand (σ = 1, з перенесенням стану)',
    billing: 'утримання — цілодобово; оренда — від запиту в момент імпульсу до Δ з кроком 1 с; періодичний розклад — оренда за t_boot до відомого моменту, як у rental-on-demand',
    determinism: 'за σ = 1 і t_skew = 0 усі імпульси однакові, тому план одного імпульсу є планом кожного',
  },
  run: (seed, log) => {
    const sigma = 1 as const;
    const k = 4000;
    const g = 1;
    const delta = deltaMin(REF.m, sigma, REF.lambda);
    const t = t1(REF.m);
    const eta = delta / t;
    const pulses = Math.max(20, Math.ceil(200000 / k));
    const perm = minShared({ k, sigma, window: delta, t1: t, speed: 1, migrate: true, jStar: CAL.jStar, lambda: REF.lambda, pulses, seed: seed + k, goal: 'full', target: EPS });
    const holdPerDay = perm.devices * DAY * CAL.pC;
    const bill = (d: number): number => Math.ceil(d / g - 1e-12) * g;
    const rows = [];
    for (const tb of HANDOFF_TBOOT) {
      const probe = (H: number) => {
        const plan = planPulse(k, H, t, delta, tb);
        return checkPlan(plan, k, H, t, delta, tb);
      };
      const meets = (H: number) => (k - probe(H).completed) / k <= EPS;
      let violations = 0;
      let lo = 0;
      let hi = perm.devices;
      if (!meets(hi)) throw new Error(`handoff plan with ${hi} held devices misses the goal`);
      if (meets(0)) hi = 0;
      while (hi - lo > 1) {
        const mid = Math.floor((lo + hi) / 2);
        const r = probe(mid);
        violations += r.violations;
        if ((k - r.completed) / k <= EPS) hi = mid;
        else lo = mid;
      }
      const best = probe(hi);
      const below = hi > 0 ? probe(hi - 1) : null;
      violations += best.violations + (below ? below.violations : 0);
      const withoutHeld = probe(0).completed;
      const share = hi / perm.devices;
      const predictedShare = tb <= delta - t ? 0 : tb >= delta ? 1 : eta * (1 - (delta - t) / tb);
      const relDiff = predictedShare > 0 ? Math.abs(share - predictedShare) / predictedShare : Math.abs(share);
      const periodicRent = REF.lambda * DAY * perm.devices * bill(tb + delta) * CAL.pC;
      const costPeriodic = Math.min(holdPerDay, periodicRent);
      const heldCost = hi * DAY * CAL.pC;
      const rentCost = REF.lambda * DAY * best.rented * bill(delta) * CAL.pC;
      const costRandomHandoff = Math.min(holdPerDay, heldCost + rentCost);
      const G = costRandomHandoff / costPeriodic;
      const GNoHandoff = holdPerDay / costPeriodic;
      rows.push({
        sigma, k, tBoot: tb, g, delta, t1: t, eta, permDevices: perm.devices, heldDevices: hi, rentedDevices: best.rented,
        completed: best.completed, completedWithOneLessHeld: below ? below.completed : null, completedWithoutHeld: withoutHeld,
        missRate: (k - best.completed) / k, violations,
        share, predictedShare, relDiff, pass: relDiff <= 0.05,
        holdPerDay, periodicRent, costPeriodic, heldCost, rentCost, costRandomHandoff, G, GNoHandoff, predictedGWithoutRent: predictedShare * GNoHandoff, rentShareOfCost: rentCost / costRandomHandoff,
      });
      log(`tBoot=${tb}: held=${hi}/${perm.devices} share=${share.toFixed(4)} pred=${predictedShare.toFixed(4)} rented=${best.rented} G=${G.toFixed(1)} (no handoff ${GNoHandoff.toFixed(1)}) violations=${violations}`);
    }
    const fails = rows.filter((r) => !r.pass).length;
    const violations = rows.reduce((s, r) => s + r.violations, 0);
    return { epsMax: EPS, rows, fails, violations, verdict: fails === 0 && violations === 0 ? 'confirmed' : 'falsified' };
  },
};

// ------------------------------------------------------------------------------------------------
// committee-large
const LARGE_C = [39, 63, 161];
const LARGE_P = [0.3, 0.4];

// Exact binomial tail P(Bin(c, p) > c/2) for odd c, (2.29).
export const captureTail = (c: number, p: number): number => {
  const lf = (n: number): number => {
    let s = 0;
    for (let i = 2; i <= n; i++) s += Math.log(i);
    return s;
  };
  let s = 0;
  for (let j = (c + 1) / 2; j <= c; j++) s += Math.exp(lf(c) - lf(j) - lf(c - j) + j * Math.log(p) + (c - j) * Math.log(1 - p));
  return s;
};

export const committeeLarge: Experiment = {
  slug: 'committee-large',
  title: 'Комітет верифікаторів великого розміру: 39, 63 і 161 член за обох правил квоти',
  result: 'Результат 1',
  prediction:
    'За σ ∈ {0; 1}, частки 0,3 і 0,4, c ∈ {39; 63; 161}, t_att = Δ + d₀^(q), жеребкування за квотою і обох правил квоти (вилучення обнуляє квоту і не обнуляє) в кожній точці, де виконується (2.30) p_cap(c, p) ≤ ε_max − ε, середня частка впливу не перевищує межі (3.16) η·M/(η·M + (1 − ε_max)·k_h) більш ніж на 0,01, а хибні вилучення не перевищують δ. Спростування: перевищення хоча б в одній такій точці.',
  params: {
    sigma: [0, 1],
    p: LARGE_P,
    c: LARGE_C,
    tAtt: 'Δ + d₀^(q)',
    committeeBy: 'квота (один квиток на одиницю квоти, з поверненням)',
    rules: ['reset', 'keep'],
    windows: {
      deltaMin: 'Δ_min з (2.10), як у прогоні чесної більшості: 21,13 с (σ = 0) і 6,19 с (σ = 1)',
      globalMargin: 'вікно глобальної області з ε(Δ) = ε_max/2 (підрозділ 2.7): 22,73 с (σ = 0) і 6,41 с (σ = 1)',
    },
    epsOfWindow: 'ε(Δ) — точна ймовірність пропуску чесного вузла за моделлю затримки стенда (зсув 0,1 с, розподіл Ерланга з квантилем 2 с рівня 0,99)',
    condition230: 'p_cap(c, p) ≤ ε_max − ε(Δ) з точним хвостом (2.29) і p — цільовою часткою; додатково наведено умову з поділом бюджету навпіл p_cap ≤ ε_max/2',
    M: 'round(p/(1 − p)·(1 − ε_max)·k_h/η), η = Δ/t₁ обраного вікна',
    honest: 1000,
    adversary: 'стратегія naive-all: ⌈10·η·M⌉ ідентичностей, фіксований порядок, затримка 0',
    control: 'для кожного вікна, σ і p — прогін без комітету (один верифікатор області)',
    horizonDays: 30,
    falseEvictions: 'на вузол за рік; δ = 0,01; за 82 вузло-роки очікувана кількість на межі δ — 0,82, тому до точкової оцінки додано 99-відсотковий інтервал Пуассона; спростування за хибними вилученнями — нижня межа інтервалу більша за δ',
    seeds: 'ті самі, що в прогоні чесної більшості',
  },
  run: (seed, log) => {
    const rows = [];
    for (const windowName of ['deltaMin', 'globalMargin'] as const) {
      for (const sigma of [0, 1] as const) {
        const delta = windowName === 'deltaMin' ? deltaMin(REF.m, sigma, REF.lambda) : windowForMiss(sigma, EPS / 2, REF.m);
        const eps = honestMissProb(sigma, delta, REF.m);
        const eta = etaOf(sigma, delta, 1, REF.m);
        for (const p of LARGE_P) {
          const M = Math.round((p / (1 - p)) * (1 - EPS) * 1000 / eta);
          const etaM = eta * M;
          const boundNominal = etaM / (etaM + (1 - EPS) * 1000);
          for (const c of [0, ...LARGE_C]) {
            for (const rule of c === 0 ? (['reset'] as const) : (['reset', 'keep'] as const)) {
              const r = new Scope(scopeBase(seed, { sigma, window: delta, devices: M, sybils: Math.ceil(10 * etaM), strategy: 'focus', committee: c, committeeBy: 'quota', tAtt: c > 0 ? delta + CAL.d0q99 : 'next', quotaOnEviction: rule })).run();
              const s = summarize(r);
              const nodeYears = 1000 * (r.cfg.horizon / YEAR);
              const [evLo, evHi] = poissonInterval(r.honestEvictions, 0.01);
              const pCap = c > 0 ? captureTail(c, p) : 0;
              const holds230 = c > 0 && pCap <= EPS - eps;
              const holds230Half = c > 0 && pCap <= EPS / 2;
              const ps = r.pulses.filter((x) => x.time >= r.cfg.tMat);
              const checked = ps.reduce((a, x) => a + x.checked, 0);
              const captured = ps.reduce((a, x) => a + x.capturedCommittees, 0);
              const influencePass = s.influenceMean <= boundNominal + 0.01;
              const falseEvPerNodeYear = r.honestEvictions / nodeYears;
              const falseEvSignificant = evLo / nodeYears > CAL.delta;
              rows.push({
                window: windowName, sigma, delta, eps, eta, p, M, c, rule,
                pCap, holds230, holds230Half,
                influenceMean: s.influenceMean, influenceMax: s.influenceMax, boundNominal, influencePass,
                pAdvMean: s.pAdvMean, pCapAtRealized: c > 0 ? captureTail(c, Math.min(0.999999, Math.max(1e-9, s.pAdvMean))) : 0,
                captureRate: checked ? captured / checked : 0,
                honestEvictions: r.honestEvictions, nodeYears, falseEvPerNodeYear, falseEvCi99: [evLo / nodeYears, evHi / nodeYears], deltaBudget: CAL.delta,
                falseEvPointPass: falseEvPerNodeYear <= CAL.delta, falseEvSignificant,
                honestMissRate: s.honestMissRate, honestRejectedPerPulse: s.honestRejectedPerRecord, advLatePerPulse: s.advLatePerRecord,
                collapse: s.influenceMean > boundNominal + 0.1,
                falsifies: holds230 && (!influencePass || falseEvSignificant),
              });
              log(`${windowName} σ=${sigma} p=${p} c=${c} ${rule}: infl=${s.influenceMean.toFixed(4)} bound=${boundNominal.toFixed(4)} pCap=${pCap.toExponential(2)} (2.30)=${holds230} hEv=${r.honestEvictions} (${falseEvPerNodeYear.toFixed(3)}/node·yr)`);
            }
          }
        }
      }
    }
    const tested = rows.filter((r) => r.holds230);
    const fails = tested.filter((r) => r.falsifies).length;
    const nominalPoints = rows.filter((r) => (r.p === 0.3 && r.c === 39) || (r.p === 0.4 && r.c === 161)).map((r) => ({ window: r.window, sigma: r.sigma, p: r.p, c: r.c, rule: r.rule, holds230: r.holds230, influenceMean: r.influenceMean, boundNominal: r.boundNominal, influencePass: r.influencePass, falseEvPerNodeYear: r.falseEvPerNodeYear, falseEvSignificant: r.falseEvSignificant }));
    return {
      epsMax: EPS,
      rows,
      testedPoints: tested.length,
      fails,
      nominalPoints,
      collapses: rows.filter((r) => r.collapse).map((r) => ({ window: r.window, sigma: r.sigma, p: r.p, c: r.c, rule: r.rule })),
      verdict: fails === 0 ? 'confirmed' : 'falsified',
    };
  },
};
