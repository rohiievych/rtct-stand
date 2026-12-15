// Derivative attack under the shared check (specification 2.6): eclipse of V victims with the check scope
// independent (RTCT of the 2026-12-06 edition), local (each victim checks its own scope at its own random
// moments) or global (beacon pulses).

import { CAL, REF, deltaMin, tValidMin } from '../params.ts';
import { EclipseModel, eclipseDefaults, type EclipseScope } from '../shared/eclipse.ts';
import type { Experiment } from './types.ts';

const VICTIMS = [1, 4, 16, 64];
const SCOPES: EclipseScope[] = ['independent', 'local', 'global'];
const REPLICATES = 20;
const M_MAX = 400;

export const eclipseShared: Experiment = {
  slug: 'eclipse-shared',
  title: 'Затемнення вузлів за незалежної, локальної і глобальної області перевірки',
  result: 'Результат 1',
  prediction:
    'Мінімальна кількість каналів, за якої частка перехоплених пошуків жертв не нижча 0,5: локальна область ≈ ⌈16/η⌉ і майже не залежить від V, поки V·λ·Δ ≪ 1; глобальна ≈ ⌈16·V/η⌉ (вимір). Єдиний критерій спростування: глобальна область потребує менше за 0,9·16·V/η каналів.',
  params: {
    honest: 1000,
    victims: VICTIMS,
    sybilsPerVictim: 16,
    backgroundSybils: 0,
    bucket: 8,
    scopes: SCOPES,
    sigma: 0,
    lookupIntervalSeconds: 60,
    useIntervalSeconds: 600,
    tRegenHours: 24,
    horizonHours: 24,
    warmUpHours: 6,
    adversaryLatency: 0,
    replicates: REPLICATES,
    threshold: 0.5,
    criteria: {
      hijack: 'найближчий придатний запис таблиці жертви — Сивілла (семантика прогону похідної атаки)',
      fullEclipse: 'те саме і в таблиці жертви немає жодного чесного вузла',
    },
    adversaryOrder: 'спільні області: від найближчої до жертви Сивілли назовні, у глобальній — ранг 1 усіх жертв, потім ранг 2; незалежна: EDF за строками',
    deviations:
      'Фонові Сивілли не моделюються (супротивник, що атакує жертв, не утримує їх); затримка супротивника 0 (специфікація 0.1) замість d₀ прогону похідної атаки; розігрів 6 год перед горизонтом статистики; придатний запис за спільної області — лише з токеном останнього імпульсу області (протокол, п. 5 концепції). Контроль узгодженості з офіційним прогоном похідної атаки — з фоновими Сивіллами і затримкою d₀.',
  },
  run: (seed, log) => {
    const window = deltaMin(REF.m, 0, REF.lambda);
    const tValid = tValidMin(REF.m);
    const eta = window / (2 ** REF.m / CAL.h1Min);
    const base = (o: Parameters<typeof eclipseDefaults>[0]) => eclipseDefaults({ m: REF.m, lambda: REF.lambda, window, tValid, jStar: CAL.jStar, ...o });

    // Consistency control: the independent scope with the derivative-attack setting (984 background Sybils,
    // adversary latency d0, no warm-up) against the official rtct column (channels 0, 1, 2, 4, 8, 16).
    const official: Record<number, number> = { 0: 0, 1: 0.004, 2: 0.906, 4: 0.938, 8: 1, 16: 1 };
    const control = [0, 1, 2, 4, 8, 16].map((M) => {
      const sh: number[] = [];
      for (let r = 0; r < REPLICATES; r++) sh.push(new EclipseModel(base({ seed: (seed + 1000003 * r) >>> 0, scope: 'independent', channels: M, background: 984, advLatency: CAL.d0, warmUp: 0 })).run().hijackedShare);
      const sorted = [...sh].sort((a, b) => a - b);
      const mean = sh.reduce((a, b) => a + b, 0) / sh.length;
      const inRange = official[M] >= sorted[0] - 1e-9 && official[M] <= sorted[sorted.length - 1] + 1e-9;
      log(`control M=${M}: mean=${mean.toFixed(3)} range=[${sorted[0].toFixed(3)}, ${sorted[sorted.length - 1].toFixed(3)}] official=${official[M]}`);
      return { channels: M, mean, min: sorted[0], median: sorted[Math.floor(sorted.length / 2)], max: sorted[sorted.length - 1], official: official[M], officialWithinReplicateRange: inRange };
    });

    const curves = [];
    const minimal = [];
    for (const scope of SCOPES) {
      for (const V of VICTIMS) {
        let mHijack: number | null = null;
        let mFull: number | null = null;
        for (let M = 0; M <= M_MAX && (mHijack === null || mFull === null); M++) {
          let h = 0;
          let f = 0;
          let blocked = 0;
          let lookups = 0;
          const perRep: number[] = [];
          for (let r = 0; r < REPLICATES; r++) {
            const o = new EclipseModel(base({ seed: (seed + 7777 * V + 1000003 * r) >>> 0, scope, victims: V, channels: M })).run();
            h += o.hijackedShare;
            f += o.fullEclipseShare;
            blocked += o.blocked;
            lookups += o.lookups;
            perRep.push(o.hijackedShare);
          }
          const row = { scope, victims: V, channels: M, hijackedShare: h / REPLICATES, fullEclipseShare: f / REPLICATES, blockedShare: lookups ? blocked / lookups : 0, hijackedMinReplicate: Math.min(...perRep), hijackedMaxReplicate: Math.max(...perRep) };
          curves.push(row);
          if (mHijack === null && row.hijackedShare >= 0.5) mHijack = M;
          if (mFull === null && row.fullEclipseShare >= 0.5) mFull = M;
        }
        const pred = scope === 'global' ? Math.ceil((16 * V) / eta) : scope === 'local' ? Math.ceil(16 / eta) : null;
        const res = { scope, victims: V, minChannelsHijack: mHijack, minChannelsFullEclipse: mFull, predicted: pred, perVictimHijack: mHijack === null ? null : mHijack / V, vOverEta: V / eta, bucketVOverEta: (8 * V) / eta };
        minimal.push(res);
        log(`${scope} V=${V}: hijack≥0.5 at M=${mHijack}, full eclipse≥0.5 at M=${mFull} (pred ${pred ?? '—'}, V/η=${(V / eta).toFixed(2)}, 8V/η=${((8 * V) / eta).toFixed(1)})`);
      }
    }
    const globalRows = minimal.filter((r) => r.scope === 'global');
    const falsified = globalRows.some((r) => r.minChannelsHijack !== null && r.minChannelsHijack < 0.9 * ((16 * r.victims) / eta));
    return {
      eta,
      window,
      tValid,
      control,
      controlConsistent: control.every((c) => c.officialWithinReplicateRange),
      minimal,
      curves,
      verdict: { globalScope: falsified ? 'falsified' : 'confirmed', localScope: 'measurement', scaling: 'measurement' },
    };
  },
};
