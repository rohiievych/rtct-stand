// Figures of the shared-check experiments (seed 20261210), built from run outputs only.
// node src/figures-shared.ts [--runs runs] [--out figures]
// File names follow the experiment slug; figures/index.json gets the runId of every figure (merged with the
// entries written by figures.ts and figures-analytic.ts).

import { readdirSync, readFileSync, writeFileSync, mkdirSync, existsSync } from 'node:fs';
import { join } from 'node:path';
import { lineChart, heatMap, type Series } from './plot/svg.ts';
import { epsMax, REF } from './params.ts';

const args = process.argv.slice(2);
const opt = (n: string, d: string): string => (args.includes(`--${n}`) ? args[args.indexOf(`--${n}`) + 1] : d);
const runsDir = opt('runs', 'runs');
const outDir = opt('out', 'figures');
mkdirSync(outDir, { recursive: true });

// Latest clean run of a slug with the seed of the shared-check series.
const load = (slug: string): { runId: string; out: any } | null => {
  if (!existsSync(runsDir)) return null;
  const c = readdirSync(runsDir)
    .filter((d) => d.startsWith(`${slug}-`) && d.endsWith('-20261210'))
    .map((d) => ({ d, m: JSON.parse(readFileSync(join(runsDir, d, 'manifest.json'), 'utf8')) }))
    .filter((x) => x.m.slug === slug && !x.m.dirty)
    .sort((a, b) => (a.m.startedAt < b.m.startedAt ? 1 : -1));
  if (!c.length) return null;
  return { runId: c[0].m.runId, out: JSON.parse(readFileSync(join(runsDir, c[0].d, 'output.json'), 'utf8')) };
};

const indexPath = join(outDir, 'index.json');
const index: Record<string, { runId: string; caption: string }> = existsSync(indexPath) ? JSON.parse(readFileSync(indexPath, 'utf8')) : {};
const save = (name: string, runId: string, caption: string, svg: string): void => {
  writeFileSync(join(outDir, `${name}.svg`), svg + '\n');
  index[name] = { runId, caption };
  console.log(`${name}.svg <- ${runId}`);
};
const dec = (v: number, d = 2): string => v.toFixed(d).replace('.', ',');
const EPS_MAX = epsMax(REF.lambda);

// --- спільна проти незалежної ------------------------------------------------------------------
const svi = load('shared-vs-independent');
if (svi) {
  const rows = svi.out.rows as any[];
  const pick = (schedule: string, sigma: number, migrate: boolean | null) => rows.filter((r) => r.schedule === schedule && r.sigma === sigma && (migrate === null || r.migrate === migrate));
  const ch = (r: any) => (r.schedule === 'independent' ? r.full.channels : r.full.devices);
  const series: Series[] = [
    { label: 'спільна випадкова, σ = 0', points: pick('shared-random', 0, null).map((r) => [r.k, ch(r)]), marker: 'circle', gray: 0 },
    { label: 'спільна випадкова, σ = 1', points: pick('shared-random', 1, true).map((r) => [r.k, ch(r)]), marker: 'triangle', gray: 0, dash: '2,2' },
    { label: 'незалежна, σ = 0', points: pick('independent', 0, null).map((r) => [r.k, ch(r)]), marker: 'square', gray: 0.55 },
    { label: 'незалежна, σ = 1', points: pick('independent', 1, null).map((r) => [r.k, ch(r)]), marker: 'diamond', gray: 0.55, dash: '2,2' },
  ];
  save('shared-vs-independent', svi.runId, 'Мінімальна кількість каналів супротивника для повного утримання k ідентичностей за спільної і за незалежної випадкової перевірки', lineChart({ xLabel: 'кількість ідентичностей k', yLabel: 'мінімальна кількість каналів M', xLog: true, yLog: true, series, legend: 'top-left' }));
  const ratios = svi.out.ratios as any[];
  const rs = (sigma: number, goal: 'full' | 'survive', st: Partial<Series>, label: string): Series => ({ label, points: ratios.filter((r) => r.sigma === sigma).map((r) => [r.k, r[goal]]), ...st });
  save('shared-vs-independent-ratio', svi.runId, 'Відношення мінімальних кількостей каналів за спільної і за незалежної перевірки залежно від кількості ідентичностей', lineChart({
    xLabel: 'кількість ідентичностей k', yLabel: 'відношення кількостей каналів', xLog: true, yLog: true,
    series: [
      rs(0, 'full', { marker: 'circle', gray: 0 }, 'σ = 0, повне утримання'),
      rs(0, 'survive', { marker: 'circle', gray: 0.6, dash: '6,3' }, 'σ = 0, утримання без вилучень'),
      rs(1, 'full', { marker: 'triangle', gray: 0 }, 'σ = 1, повне утримання'),
      rs(1, 'survive', { marker: 'triangle', gray: 0.6, dash: '6,3' }, 'σ = 1, утримання без вилучень'),
    ],
    hLines: [
      { y: svi.out.asymptote.sigma0, label: `межа σ = 0: ${dec(svi.out.asymptote.sigma0, 1)}`, labelAt: 'left' },
      { y: svi.out.asymptote.sigma1, label: `межа σ = 1: ${dec(svi.out.asymptote.sigma1, 1)}` },
    ],
    legend: 'bottom-right',
  }));
}

// --- коефіцієнт переваги -------------------------------------------------------------------------
const ha = load('hardware-advantage');
if (ha) {
  const rows = (ha.out.rows as any[]).filter((r) => r.m === 22 && r.tSkew === 0);
  const s0 = rows.filter((r) => r.sigma === 0);
  const s1m = rows.filter((r) => r.sigma === 1 && r.devices === 10 && r.migrate === true);
  const s1n = rows.filter((r) => r.sigma === 1 && r.devices === 1 && r.migrate === false);
  save('hardware-advantage', ha.runId, 'Коефіцієнт переваги супротивника η залежно від відносної швидкості його обладнання (m = 22 біти, опорні вікна)', lineChart({
    xLabel: 'відносна швидкість обладнання h_adv/h_1^min', yLabel: 'токенів на канал за імпульс η', xLog: true, yLog: true,
    series: [
      { label: 'σ = 0, виміряне середнє', points: s0.map((r) => [r.r, r.mean]), marker: 'circle', gray: 0, width: 0.01 },
      { label: 'σ = 0, формула (Δ + t_skew)·h_adv/2^m', points: s0.map((r) => [r.r, r.formula]), marker: 'none', gray: 0 },
      { label: 'σ = 1 з перенесенням стану, 10 каналів', points: s1m.map((r) => [r.r, r.max / 10]), marker: 'triangle', gray: 0.45, width: 0.01 },
      { label: 'σ = 1, формула ⌊10·η⌋/10', points: s1m.map((r) => [r.r, r.formula / 10]), marker: 'none', gray: 0.45, dash: '6,3' },
      { label: 'σ = 1 без перенесення, 1 канал', points: s1n.map((r) => [r.r, r.max]), marker: 'square', gray: 0.7, width: 0.01 },
    ],
    legend: 'top-left',
  }));
}

// --- ротація і квота ----------------------------------------------------------------------------
const qr = load('quota-rotation');
if (qr) {
  const rows = (qr.out.rows as any[]).filter((r) => r.sigma === 0);
  const names: Record<string, string> = { 'fixed-set': 'фіксована множина', 'rotation-grey': 'ротація «сіра зона»', 'split-max': 'максимальне розщеплення', 'naive-all': 'усі ідентичності поспіль', 'eviction-reentry': 'вилучення і повторний вхід' };
  const style: Record<string, Partial<Series>> = { 'fixed-set': { marker: 'circle', gray: 0 }, 'rotation-grey': { marker: 'square', gray: 0.3, dash: '6,3' }, 'split-max': { marker: 'triangle', gray: 0.5 }, 'naive-all': { marker: 'diamond', gray: 0.15, dash: '2,2' }, 'eviction-reentry': { marker: 'square', gray: 0.7 } };
  const strategies = Object.keys(names);
  const Ms = [...new Set(rows.map((r) => r.M))].sort((a, b) => a - b);
  const eta = rows[0].eta;
  const bound: Series = { label: 'межа η·M/(η·M + (1 − ε_max)·k_h)', points: Ms.map((M) => [M, (eta * M) / (eta * M + (1 - EPS_MAX) * 1000)]), marker: 'none', gray: 0, width: 2.2 };
  save('quota-rotation', qr.runId, 'Частка впливу супротивника за квотою залежно від кількості каналів для п’яти стратегій керування ідентичностями (σ = 0)', lineChart({
    xLabel: 'кількість каналів супротивника M', yLabel: 'частка впливу за квотою', xLog: true,
    series: [bound, ...strategies.map((s) => ({ label: names[s], points: rows.filter((r) => r.strategy === s).map((r) => [r.M, r.influenceMean] as [number, number]), ...style[s] }))],
    legend: 'top-left',
  }));
  save('quota-rotation-presence', qr.runId, 'Частка ідентичностей супротивника серед присутніх залежно від кількості каналів: розщеплення підіймає присутність, але не вплив за квотою (σ = 0)', lineChart({
    xLabel: 'кількість каналів супротивника M', yLabel: 'частка присутніх ідентичностей супротивника', xLog: true, yRange: [0, 1],
    series: strategies.map((s) => ({ label: names[s], points: rows.filter((r) => r.strategy === s).map((r) => [r.M, r.presenceMean] as [number, number]), ...style[s] })),
    legend: 'below',
  }));
}

// --- чесна більшість і комітет -----------------------------------------------------------------
const hm = load('honest-majority');
if (hm) {
  const rows = hm.out.rows as any[];
  const s0 = rows.filter((r) => r.sigma === 0);
  const by = (rule: string) => s0.filter((r) => r.rule === rule).sort((a, b) => a.M - b.M);
  const com = (c: number) => s0.filter((r) => r.rule === 'quota-shared-committee' && r.committeeBy === 'quota' && r.c === c && r.tAtt === 'Δ+d0q').sort((a, b) => a.M - b.M);
  const eta = by('quota-shared')[0].eta;
  const Mgrid: number[] = [];
  for (let M = 1; M <= 500; M *= 1.1) Mgrid.push(M);
  save('honest-majority', hm.runId, 'Частка впливу супротивника залежно від кількості каналів за чотирьох правил голосування (σ = 0, k_h = 1000)', lineChart({
    xLabel: 'кількість каналів супротивника M', yLabel: 'частка впливу супротивника', xLog: true, yRange: [0, 1],
    series: [
      { label: 'межа η·M/(η·M + (1 − ε_max)·k_h)', points: Mgrid.map((M) => [M, (eta * M) / (eta * M + (1 - EPS_MAX) * 1000)]), marker: 'none', gray: 0, width: 2.2 },
      { label: 'одна ідентичність — один голос, незалежна', points: by('presence-independent').map((r) => [r.M, r.influenceMean]), marker: 'square', gray: 0.6, dash: '6,3' },
      { label: 'квота, незалежна перевірка', points: by('quota-independent').map((r) => [r.M, r.influenceMean]), marker: 'diamond', gray: 0.6 },
      { label: 'одна ідентичність — один голос, спільна', points: by('presence-shared').map((r) => [r.M, r.influenceMean]), marker: 'triangle', gray: 0.35, dash: '2,2' },
      { label: 'квота, спільна перевірка', points: by('quota-shared').map((r) => [r.M, r.influenceMean]), marker: 'circle', gray: 0 },
      { label: 'квота, спільна, комітет c = 31', points: com(31).map((r) => [r.M, r.influenceMean]), marker: 'circle', gray: 0.8 },
    ],
    legend: 'below',
  }));
  const ps = [0.05, 0.1, 0.2];
  const cap: Series[] = [];
  const pStyle: Partial<Series>[] = [{ marker: 'circle', gray: 0 }, { marker: 'square', gray: 0.35 }, { marker: 'triangle', gray: 0.6 }];
  ps.forEach((p, i) => {
    const r = s0.filter((x) => x.rule === 'quota-shared-committee' && x.committeeBy === 'quota' && x.tAtt === 'Δ+d0q' && x.p === p).sort((a, b) => a.c - b.c);
    cap.push({ label: `виміряно, p = ${dec(p)}`, points: r.filter((x) => x.captureRate > 0).map((x) => [x.c, x.captureRate]), ...pStyle[i], width: 0.01 });
    cap.push({ label: `біноміальний хвіст, p = ${dec(p)}`, points: r.map((x) => [x.c, x.predictedRate]), marker: 'none', gray: pStyle[i].gray, dash: '6,3' });
  });
  save('honest-majority-committee', hm.runId, 'Частота захоплення комітету верифікаторів залежно від його розміру: виміряна і біноміальний хвіст із реалізованою часткою квоти (σ = 0; нульові частоти не показано)', lineChart({
    xLabel: 'розмір комітету c', yLabel: 'частота захоплення комітету', yLog: true, yRange: [1e-8, 1], series: cap, legend: 'bottom-left',
  }));
  const Cs = [1, 3, 7, 15, 31];
  const cStyle: Partial<Series>[] = [{ marker: 'square', gray: 0.75 }, { marker: 'diamond', gray: 0.6 }, { marker: 'triangle', gray: 0.45 }, { marker: 'square', gray: 0.25, dash: '2,2' }, { marker: 'circle', gray: 0 }];
  const qs = by('quota-shared');
  save('honest-majority-collapse', hm.runId, 'Частка впливу супротивника залежно від цільової частки його квоти для різних розмірів комітету: захоплені комітети відхиляють чесні токени, і вплив зростає стрибком (σ = 0)', lineChart({
    xLabel: 'цільова частка квоти супротивника p', yLabel: 'частка впливу супротивника', yRange: [0, 1],
    series: [
      { label: 'без комітету', points: qs.map((r) => [r.p, r.influenceMean]), marker: 'none', gray: 0, width: 2.2 },
      ...Cs.map((c, i) => ({ label: `комітет c = ${c}`, points: com(c).map((r) => [r.p, r.influenceMean] as [number, number]), ...cStyle[i] })),
    ],
    legend: 'bottom-right',
  }));
}

// --- оренда на вимогу ---------------------------------------------------------------------------
const ro = load('rental-on-demand');
if (ro) {
  const rows = (ro.out.rows as any[]).filter((r) => r.tBoot > 0);
  const st: Record<string, Partial<Series>> = { '0|1': { marker: 'circle', gray: 0 }, '0|60': { marker: 'circle', gray: 0.6, dash: '6,3' }, '1|1': { marker: 'triangle', gray: 0 }, '1|60': { marker: 'triangle', gray: 0.6, dash: '6,3' } };
  const ser = (sigma: number, g: number): Series => ({ label: `σ = ${sigma}, оплата кроком ${g} с`, points: rows.filter((r) => r.sigma === sigma && r.g === g).map((r) => [r.tBoot, r.G]), ...st[`${sigma}|${g}`] });
  const d0 = rows.find((r) => r.sigma === 0).delta;
  const d1 = rows.find((r) => r.sigma === 1).delta;
  save('rental-on-demand', ro.runId, 'Виграш від непередбачуваності моменту G (вартість утримання за спільної випадкової перевірки до вартості за періодичної з відомим моментом) залежно від часу піднімання орендованої потужності', lineChart({
    xLabel: 'час піднімання орендованої потужності t_boot, с', yLabel: 'виграш G', xLog: true, yLog: true,
    series: [ser(0, 1), ser(0, 60), ser(1, 1), ser(1, 60)],
    vLines: [{ x: d0, label: `Δ = ${dec(d0)} с (σ = 0)` }, { x: d1 - 4.194304, label: 'Δ − t_1 (σ = 1)' }],
    legend: 'bottom-right',
  }));
}

// --- затемнення ---------------------------------------------------------------------------------
const ec = load('eclipse-shared');
if (ec) {
  const mins = ec.out.minimal as any[];
  const eta = ec.out.eta as number;
  const V = [...new Set(mins.map((r) => r.victims))].sort((a, b) => a - b) as number[];
  const names: Record<string, string> = { independent: 'незалежна перевірка', local: 'локальна спільна область', global: 'глобальна спільна область' };
  const style: Record<string, Partial<Series>> = { independent: { marker: 'square', gray: 0.55 }, local: { marker: 'triangle', gray: 0.3, dash: '6,3' }, global: { marker: 'circle', gray: 0 } };
  const ser = (field: string): Series[] => Object.keys(names).map((s) => ({ label: names[s], points: mins.filter((r) => r.scope === s && r[field] !== null).map((r) => [r.victims, r[field]] as [number, number]), ...style[s] }));
  save('eclipse-shared', ec.runId, 'Мінімальна кількість каналів супротивника, за якої перехоплено не менше половини пошуків жертв, залежно від кількості жертв для трьох областей перевірки', lineChart({
    xLabel: 'кількість жертв V', yLabel: 'мінімальна кількість каналів M', xLog: true, yLog: true,
    series: [...ser('minChannelsHijack'), { label: 'V/η', points: V.map((v) => [v, v / eta]), marker: 'none', gray: 0.5, width: 1 }, { label: '16·V/η (передбачення)', points: V.map((v) => [v, (16 * v) / eta]), marker: 'none', gray: 0.75, dash: '2,3', width: 1 }],
    legend: 'top-left',
  }));
  save('eclipse-shared-full', ec.runId, 'Мінімальна кількість каналів супротивника для повного затемнення (у таблиці жертви немає чесних вузлів) не менше половини часу залежно від кількості жертв', lineChart({
    xLabel: 'кількість жертв V', yLabel: 'мінімальна кількість каналів M', xLog: true, yLog: true,
    series: [...ser('minChannelsFullEclipse'), { label: '8·V/η (таблиця на 8 позицій)', points: V.map((v) => [v, (8 * v) / eta]), marker: 'none', gray: 0.5, width: 1 }],
    legend: 'top-left',
  }));
}

// --- область допустимих режимів -----------------------------------------------------------------
const fr = load('feasible-region-shared');
if (fr) {
  const f = fr.out.figure;
  const map = f.map;
  const o0 = map.optimum.find((o: any) => o.sigma === 0);
  const o1 = map.optimum.find((o: any) => o.sigma === 1);
  save('feasible-region-shared', fr.runId, 'Критерій безпеки Sec = log₁₀ C_day над площиною (m, Δ) за λ = 1/3600 с⁻¹, межі області допустимих режимів і оптимуми (k_ref = 10⁴, h_adv = h₁^min; нижче кривої Δ_min для σ = 1 режими недопустимі для обох σ і не зафарбовані; обмеження ρ_max за цієї λ не активне)', heatMap({
    xLabel: 'складність m, біт', yLabel: 'вікно відповіді Δ, с', zLabel: 'Sec = log_{10} C_{day}',
    x: map.mAxis, y: map.deltaAxis, z: (map.sec as number[][]).map((row: number[], iy: number) => row.map((v, ix) => (map.deltaAxis[iy] < map.deltaMin[ix].sigma1 ? null : v))),
    overlays: [
      { label: 'Δ_min(m), σ = 0', points: map.deltaMin.map((p: any) => [p.m, p.sigma0]), gray: 0, width: 1.8 },
      { label: 'Δ_min(m), σ = 1', points: map.deltaMin.map((p: any) => [p.m, p.sigma1]), gray: 0, dash: '6,3', width: 1.8 },
    ],
    hLines: [{ y: map.deltaCap, label: `Δ_cap = ${map.deltaCap} с` }],
    points: [
      { x: o0.m, y: o0.delta, label: `оптимум σ = 0: m* = ${dec(o0.m)}`, marker: 'diamond' },
      { x: o1.m, y: o1.delta, label: `оптимум σ = 1: m* = ${dec(o1.m)}`, marker: 'circle' },
    ],
    legend: 'bottom-right',
  }));
  const along = f.along as any[];
  save('feasible-region-shared-objective', fr.runId, 'Цільова функція J уздовж межі своєчасності Δ = Δ_min(m) за λ = 1/3600 с⁻¹, одиничних ваг і h_adv = h₁^min', lineChart({
    xLabel: 'складність m, біт', yLabel: 'цільова функція J',
    series: [
      { label: 'σ = 0', points: along.filter((p) => p.J0 !== null).map((p) => [p.m, p.J0]), marker: 'none', gray: 0, width: 1.8 },
      { label: 'σ = 1 з перенесенням стану', points: along.filter((p) => p.J1 !== null).map((p) => [p.m, p.J1]), marker: 'none', gray: 0.45, dash: '6,3', width: 1.8 },
      { label: `оптимум σ = 0: m* = ${dec(o0.m)}`, points: along.filter((p) => Math.abs(p.m - o0.m) < 1e-9).map((p) => [p.m, p.J0]), marker: 'diamond', gray: 0 },
      { label: `оптимум σ = 1: m* = ${dec(o1.m)}`, points: along.filter((p) => Math.abs(p.m - o1.m) < 1e-9).map((p) => [p.m, p.J1]), marker: 'circle', gray: 1 },
    ],
    legend: 'bottom-right',
  }));
}

// --- розкид імпульсу ----------------------------------------------------------------------------
const bs = load('beacon-skew');
if (bs) {
  const rows = bs.out.rows as any[];
  const st: Record<string, Partial<Series>> = { '0|i': { marker: 'circle', gray: 0.55, dash: '6,3' }, '0|ii': { marker: 'circle', gray: 0 }, '1|i': { marker: 'triangle', gray: 0.55, dash: '6,3' }, '1|ii': { marker: 'triangle', gray: 0 } };
  const lab = (sigma: number, mode: string) => `σ = ${sigma}, ${mode === 'i' ? 'Δ = Δ_min' : 'Δ = Δ_min + t_skew'}`;
  const ser = (sigma: number, mode: string, f: (r: any) => number): Series => ({ label: lab(sigma, mode), points: rows.filter((r) => r.sigma === sigma && r.mode === mode).map((r) => [r.tSkew, f(r)]), ...st[`${sigma}|${mode}`] });
  save('beacon-skew', bs.runId, 'Частка хибних відхилень чесних ідентичностей залежно від розкиду отримання імпульсу маяка за незмінного і за компенсованого вікна', lineChart({
    xLabel: 'розкид отримання імпульсу t_skew, с', yLabel: 'частка хибних відхилень p_fp', yLog: true,
    series: [ser(0, 'i', (r) => r.pFp), ser(0, 'ii', (r) => r.pFp), ser(1, 'i', (r) => r.pFp), ser(1, 'ii', (r) => r.pFp)],
    hLines: [{ y: rows[0].epsMax, label: 'ε_max' }],
    legend: 'bottom-left',
  }));
  const ii = (sigma: number) => rows.filter((r) => r.sigma === sigma && r.mode === 'ii');
  save('beacon-skew-eta', bs.runId, 'Коефіцієнт переваги супротивника за компенсованого вікна Δ = Δ_min + t_skew: виміряний і формула (Δ_min + 2·t_skew)·h_adv/2^m', lineChart({
    xLabel: 'розкид отримання імпульсу t_skew, с', yLabel: 'токенів на канал за імпульс η',
    series: [
      { label: 'σ = 0, виміряне середнє', points: ii(0).map((r) => [r.tSkew, r.etaPerDevice]), marker: 'circle', gray: 0, width: 0.01 },
      { label: 'σ = 1, виміряне (10 каналів)', points: ii(1).map((r) => [r.tSkew, r.etaPerDevice]), marker: 'triangle', gray: 0.45, width: 0.01 },
      { label: 'формула, σ = 0', points: ii(0).map((r) => [r.tSkew, r.etaFormula]), marker: 'none', gray: 0 },
      { label: 'формула, σ = 1', points: ii(1).map((r) => [r.tSkew, r.etaFormula]), marker: 'none', gray: 0.45, dash: '6,3' },
    ],
    legend: 'top-left',
  }));
}

// --- відтік чесних вузлів -----------------------------------------------------------------------
const hc = load('honest-churn-quota');
if (hc) {
  const rows = (hc.out.rows as any[]).filter((r) => r.shape !== null);
  const shapes = [...new Set(rows.map((r) => r.shape))] as number[];
  const st: Partial<Series>[] = [{ marker: 'circle' }, { marker: 'square' }, { marker: 'triangle' }];
  const series: Series[] = [];
  for (const a of [0.5, 0.9])
    shapes.forEach((k, i) =>
      series.push({ label: `форма ${dec(k)}, доступність ${dec(a, 1)}`, points: rows.filter((r) => r.shape === k && r.availability === a).map((r) => [r.meanSessionHours, r.influenceMean]), ...st[i], gray: a === 0.5 ? 0 : 0.55, dash: a === 0.5 ? undefined : '6,3' }),
    );
  const b5 = rows.find((r) => r.availability === 0.5).boundNominal;
  const b9 = rows.find((r) => r.availability === 0.9).boundNominal;
  save('honest-churn-quota', hc.runId, 'Частка впливу супротивника за відтоку чесних вузлів залежно від середньої тривалості сесії: вилучення за відсутність обнуляє квоту, і межа з очікуваною кількістю присутніх порушується (σ = 0, M = 49)', lineChart({
    xLabel: 'середня тривалість сесії, год', yLabel: 'частка впливу супротивника', xLog: true, yRange: [0, 0.6],
    series,
    hLines: [{ y: b5, label: `межа за доступності 0,5: ${dec(b5, 3)}`, labelAt: 'left' }, { y: b9, label: `межа за доступності 0,9: ${dec(b9, 3)}`, labelAt: 'left' }],
    legend: 'below',
  }));
}

writeFileSync(indexPath, JSON.stringify(index, null, 2) + '\n');
