// Comparison with known defences on a derivative attack (eclipse of one victim plus network-wide
// presence), on the network model. Includes the third rejection criterion of the base (9.7):
// hybrid RTCT against the resident stream intensified to the same honest cost.

import { REF } from '../params.ts';
import { Network, defaultNetConfig, type Method } from '../network.ts';
import type { Experiment } from './types.ts';

export const derivativeAttacks: Experiment = {
  slug: 'derivative-attacks',
  title: 'Порівняння з відомими методами захисту на похідній атаці (затемнення вузла)',
  result: 'Результат 1',
  prediction:
    'Без повторних перевірок (відкрите членство, разове доведення роботи) супротивник утримує всі ідентичності за нульової потужності; з повторними перевірками утримання потребує каналів, а за нестачі каналів ідентичності вилучаються; подієвий потік зменшує частку перехоплених запитів жертви порівняно з резидентним потоком тієї самої вартості для чесної сторони.',
  params: {
    honest: 1000,
    sybils: 1000,
    eclipseSybils: 16,
    bucket: 8,
    channels: [0, 1, 2, 4, 8, 16],
    methods: ['none', 'pow-entry', 'periodic', 'rtct-resident', 'rtct-resident-eq', 'rtct'],
    useIntervalSeconds: 600,
    lookupIntervalSeconds: 60,
    tRegenHours: 24,
    horizonHours: 24,
  },
  run: (seed, log) => {
    const p = derivativeAttacks.params as { honest: number; sybils: number; eclipseSybils: number; bucket: number; channels: number[]; methods: string[]; useIntervalSeconds: number; lookupIntervalSeconds: number; tRegenHours: number; horizonHours: number };
    const base = (method: Method, channels: number, lambda = REF.lambda) => ({
      ...defaultNetConfig(method, seed),
      honest: p.honest, sybils: p.sybils, eclipseSybils: p.eclipseSybils, bucket: p.bucket, channels, lambda,
      useInterval: p.useIntervalSeconds, lookupInterval: p.lookupIntervalSeconds,
      tRegen: p.tRegenHours * 3600, horizon: p.horizonHours * 3600, sampleEvery: 600,
    });
    const rows = [];
    // Honest check rate under hybrid RTCT, used to set the equal-cost resident intensity.
    const probe = new Network(base('rtct', 0));
    probe.runUntil(probe.cfg.horizon);
    const lambdaEq = probe.summary().honestCheckRatePerHour / 3600;
    for (const ch of p.channels) {
      for (const m of p.methods) {
        const method = (m === 'rtct-resident-eq' ? 'rtct-resident' : m) as Method;
        const net = new Network(base(method, ch, m === 'rtct-resident-eq' ? lambdaEq : REF.lambda));
        net.runUntil(net.cfg.horizon);
        const s = { ...net.summary(), method: m, lambdaPerHour: net.cfg.lambda * 3600 };
        rows.push(s);
        log(`M=${ch} ${m}: hijacked=${s.hijackedLookupShare.toFixed(3)} sybilShare=${s.sybilShareNetwork.toFixed(3)}`);
      }
    }
    return { lambdaEqPerHour: lambdaEq * 3600, rows };
  },
};
