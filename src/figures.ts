// Builds every dissertation figure from run outputs only (no number is typed in by hand).
// node src/figures.ts [--runs runs] [--out figures]
// Each figure records the runId it was built from in figures/index.json.

import { readdirSync, readFileSync, writeFileSync, mkdirSync, existsSync } from 'node:fs';
import { join } from 'node:path';
import { lineChart, type Series } from './plot/svg.ts';

const args = process.argv.slice(2);
const opt = (n: string, d: string): string => (args.includes(`--${n}`) ? args[args.indexOf(`--${n}`) + 1] : d);
const runsDir = opt('runs', 'runs');
const outDir = opt('out', 'figures');
mkdirSync(outDir, { recursive: true });

interface Loaded {
  runId: string;
  out: any;
}

// Latest clean (non-dirty) run of a slug.
const load = (slug: string): Loaded | null => {
  if (!existsSync(runsDir)) return null;
  const cands = readdirSync(runsDir)
    .filter((d) => d.startsWith(`${slug}-`) && !d.endsWith('-dirty'))
    .map((d) => ({ d, m: JSON.parse(readFileSync(join(runsDir, d, 'manifest.json'), 'utf8')) }))
    .filter((x) => x.m.slug === slug)
    .sort((a, b) => (a.m.startedAt < b.m.startedAt ? 1 : -1));
  if (!cands.length) return null;
  return { runId: cands[0].m.runId, out: JSON.parse(readFileSync(join(runsDir, cands[0].d, 'output.json'), 'utf8')) };
};

const index: Record<string, { runId: string; caption: string }> = {};
const save = (name: string, runId: string, caption: string, svg: string): void => {
  writeFileSync(join(outDir, `${name}.svg`), svg + '\n');
  index[name] = { runId, caption };
  console.log(`${name}.svg <- ${runId}`);
};

const SIGMA_STYLE: Record<string, Partial<Series>> = {
  '0': { marker: 'circle', dash: undefined, gray: 0 },
  '0.5': { marker: 'square', dash: '6,3', gray: 0.35 },
  '1': { marker: 'triangle', dash: '2,2', gray: 0.6 },
};
const sig = (s: number): string => String(s).replace('.', ',');

// --- Result 1 -----------------------------------------------------------------------------
const sc = load('schedule-comparison');
if (sc) {
  const rows = sc.out.rows as any[];
  const sigmas = [...new Set(rows.map((r) => r.sigma))] as number[];
  const by = (kind: string, sigma: number) => rows.filter((r) => r.schedule === kind && r.sigma === sigma);
  const abs: Series[] = [];
  for (const s of [0, 1].filter((x) => sigmas.includes(x))) {
    abs.push({ label: `випадковий, σ = ${sig(s)}`, points: by('random', s).map((r) => [r.k, r.full.channels]), ...SIGMA_STYLE[String(s)], dash: undefined });
    abs.push({ label: `періодичний рознесений, σ = ${sig(s)}`, points: by('periodic', s).map((r) => [r.k, r.full.channels]), ...SIGMA_STYLE[String(s)], dash: '6,3' });
  }
  abs.push({ label: 'середнє навантаження k·a_h', points: by('random', 0).map((r) => [r.k, r.meanLoad]), marker: 'none', gray: 0.5, width: 1 });
  save('fig-5-1-channels-vs-k', sc.runId, 'Мінімальна кількість каналів для повного обслуговування залежно від кількості ідентичностей', lineChart({ xLabel: 'кількість ідентичностей k', yLabel: 'мінімальна кількість каналів M', xLog: true, yLog: true, series: abs }));

  const ratio = (goal: 'full' | 'survive'): Series[] =>
    sigmas.map((s) => ({
      label: `σ = ${sig(s)}`,
      points: by('random', s).map((r) => {
        const p = by('periodic', s).find((q) => q.k === r.k);
        return [r.k, r[goal].channels / p[goal].channels] as [number, number];
      }),
      ...SIGMA_STYLE[String(s)],
    }));
  save('fig-5-2-ratio-full', sc.runId, 'Відношення мінімальних кількостей каналів, випадковий розклад до рознесеного періодичного, повне обслуговування', lineChart({ xLabel: 'кількість ідентичностей k', yLabel: 'відношення M (випадковий / періодичний)', xLog: true, series: ratio('full'), hLines: [{ y: 1, label: 'перевага відсутня', labelAt: 'left' }], legend: 'top-right' }));
  save('fig-5-3-ratio-survive', sc.runId, 'Відношення мінімальних кількостей каналів за метою уникнення вилучення', lineChart({ xLabel: 'кількість ідентичностей k', yLabel: 'відношення M (випадковий / періодичний)', xLog: true, series: ratio('survive'), hLines: [{ y: 1, label: 'перевага відсутня', labelAt: 'left' }], legend: 'top-right' }));
}

const da = load('deadline-ablation');
if (da) {
  const rows = da.out.rows as any[];
  const series: Series[] = [];
  for (const s of [0, 1]) {
    const rr = rows.filter((r) => r.sigma === s && r.schedule === 'random');
    const pp = rows.filter((r) => r.sigma === s && r.schedule === 'periodic');
    series.push({ label: `відношення M, σ = ${sig(s)}`, points: rr.map((r) => [r.multiplier, r.full.channels / pp.find((p) => p.multiplier === r.multiplier).full.channels]), ...SIGMA_STYLE[String(s)] });
    series.push({ label: `M / k·a_h (випадковий), σ = ${sig(s)}`, points: rr.map((r) => [r.multiplier, r.full.channels / r.meanLoad]), ...SIGMA_STYLE[String(s)], dash: '6,3' });
  }
  save('fig-5-4-deadline-ablation', da.runId, 'Вимкнення жорсткого строку: відношення кількостей каналів і запас над середнім навантаженням залежно від кратності вікна', lineChart({ xLabel: 'кратність вікна відповіді до Δ_min', yLabel: 'відношення', xLog: true, series, hLines: [{ y: 1, label: '1' }], legend: 'top-right' }));
}

const ca = load('complexity-ablation');
if (ca) {
  const rows = ca.out.rows as any[];
  const series: Series[] = [];
  for (const s of [0, 1])
    for (const kind of ['random', 'periodic'])
      series.push({ label: `${kind === 'random' ? 'випадковий' : 'періодичний'}, σ = ${sig(s)}`, points: rows.filter((r) => r.sigma === s && r.schedule === kind).map((r) => [r.m, r.full.channels]), ...SIGMA_STYLE[String(s)], dash: kind === 'random' ? undefined : '6,3' });
  series.push({ label: 'середнє навантаження k·a_h', points: rows.filter((r) => r.sigma === 0 && r.schedule === 'random').map((r) => [r.m, r.meanLoad]), marker: 'none', gray: 0.5, width: 1 });
  save('fig-5-5-complexity-ablation', ca.runId, 'Вимкнення повторюваних витрат: мінімальна кількість каналів залежно від складності завдання', lineChart({ xLabel: 'складність m, біт', yLabel: 'кількість каналів M; середнє навантаження', yLog: true, series }));
}

const fp = load('false-positives');
if (fp) {
  const s0 = (fp.out.bySigma as any[]).find((x) => x.sigma === 0);
  const series: Series[] = (fp.out.bySigma as any[]).map((b) => ({ label: `виміряно, σ = ${sig(b.sigma)}`, points: b.windows.map((w: any) => [w.multiplier, w.measured]), ...SIGMA_STYLE[String(b.sigma)] }));
  series.push({ label: 'оцінка (2.13), σ = 0', points: s0.windows.map((w: any) => [w.multiplier, w.boundDeterministicLatency]), marker: 'none', dash: '2,3', gray: 0 });
  save('fig-5-6-false-positives', fp.runId, 'Частка хибних відхилень чесних вузлів залежно від вікна відповіді', lineChart({ xLabel: 'вікно відповіді, частки Δ_min', yLabel: 'частка хибних відхилень p_fp', yLog: true, series, hLines: [{ y: s0.epsMax, label: 'бюджет ε_max' }], legend: 'top-right' }));
  const clock: Series[] = (fp.out.bySigma as any[]).map((b) => ({ label: `спільний годинник, σ = ${sig(b.sigma)}`, points: b.shared.map((x: any) => [x.theta, x.measured]), ...SIGMA_STYLE[String(b.sigma)] }));
  clock.push({ label: 'локальний відлік (відносний дрейф 10⁻⁴), σ = 0', points: s0.shared.map((x: any) => [x.theta, s0.localWithDrift]), marker: 'none', gray: 0, dash: '6,3' });
  save('fig-5-7-clock-offset', fp.runId, 'Вимкнення локального відліку: частка хибних відхилень залежно від зсуву годинників', lineChart({ xLabel: 'межа зсуву годинників θ, с', yLabel: 'частка хибних відхилень p_fp', series: clock, hLines: [{ y: s0.epsMax, label: 'бюджет ε_max' }] }));
}

const bd = load('boot-delay');
if (bd) {
  const rows = bd.out.rows as any[];
  const series: Series[] = [0, 1].map((s) => ({ label: `σ = ${sig(s)}`, points: rows.filter((r) => r.sigma === s).map((r) => [r.tBoot, r.ratio]), ...SIGMA_STYLE[String(s)] }));
  save('fig-5-8-boot-delay', bd.runId, 'Відношення вартості утримання за випадкового та періодичного розкладів залежно від затримки піднімання потужності', lineChart({ xLabel: 'затримка піднімання t_boot, с', yLabel: 'відношення вартості', series, hLines: [{ y: 1, label: '1' }] }));
}

// --- Result 2 -----------------------------------------------------------------------------
const cs = load('capacity-scaling');
if (cs) {
  const rows = cs.out.rows as any[];
  const series: Series[] = [
    { label: 'виміряно', points: rows.map((r) => [r.k, r.channels]), marker: 'circle', gray: 0 },
    { label: 'середнє навантаження k·a_h', points: rows.map((r) => [r.k, r.a]), marker: 'none', gray: 0.5 },
    { label: 'наближення (3.8), z = 1,64', points: rows.map((r) => [r.k, r.sqrt[0]]), marker: 'none', dash: '6,3', gray: 0 },
    { label: 'наближення (3.8), z = 3,09', points: rows.map((r) => [r.k, r.sqrt[1]]), marker: 'none', dash: '2,2', gray: 0 },
  ];
  save('fig-5-9-capacity-scaling', cs.runId, 'Мінімальна кількість каналів залежно від кількості ідентичностей і точка зламу', lineChart({ xLabel: 'кількість ідентичностей k', yLabel: 'мінімальна кількість каналів M', xLog: true, yLog: true, series, vLines: [{ x: cs.out.kCrit, label: `k_crit = ${Math.round(cs.out.kCrit)}` }] }));
}

const cd = load('cost-decomposition');
if (cd) {
  const s = cd.out.sustained as any[];
  save('fig-5-10-sustained-share', cd.runId, 'Стійка частка пулу ресурсів входу залежно від часу відновлення ресурсу', lineChart({
    xLabel: 'час відновлення ресурсу входу t_regen, год', yLabel: 'k_sust / A',
    series: [
      { label: 'виміряно', points: s.map((x) => [x.tRegenHours, x.measuredShare]), marker: 'circle', gray: 0, dash: '1,0' },
      { label: 'вираз (3.13)', points: s.map((x) => [x.tRegenHours, x.predictedShare]), marker: 'none', gray: 0, dash: '6,3' },
    ], legend: 'top-right', yRange: [0, 1.05],
  }));
  const c = cd.out.compute as any[];
  save('fig-5-11-compute-cost', cd.runId, 'Обчислювальна складова добової вартості утримання мільйона ідентичностей залежно від коефіцієнта оптової знижки', lineChart({
    xLabel: 'коефіцієнт оптової знижки γ', yLabel: 'вартість, USD на добу',
    series: [
      { label: 'разом', points: c.map((x) => [x.gamma, x.totalPerDay]), marker: 'circle', gray: 0 },
      { label: 'оренда каналів', points: c.map((x) => [x.gamma, x.rentPerDay]), marker: 'square', gray: 0.5, dash: '6,3' },
      { label: 'енергія', points: c.map((x) => [x.gamma, x.energyPerDay]), marker: 'triangle', gray: 0.3, dash: '2,2' },
    ], legend: 'top-right', yLog: true,
  }));
}

// --- Result 3 -----------------------------------------------------------------------------
const fr = load('feasible-region');
if (fr) {
  const map = (fr.out.map as any[]).filter((x) => x.mMaxFeasible !== null);
  save('fig-5-12-feasible-region', fr.runId, 'Межа області допустимих режимів у площині (λ, m) і положення оптимуму', lineChart({
    xLabel: 'інтенсивність резидентних перевірок λ, перевірок на годину', yLabel: 'складність m, біт', xLog: true,
    series: [
      { label: 'межа області (найбільша допустима m)', points: map.map((x) => [x.lambdaPerHour, x.mMaxFeasible]), marker: 'none', gray: 0, width: 2 },
      { label: 'найкраща m за фіксованої λ', points: map.map((x) => [x.lambdaPerHour, x.mBestAtLambda]), marker: 'none', gray: 0.45, dash: '6,3' },
      { label: 'оптимум J', points: [[fr.out.optimum.lambdaPerHour, fr.out.optimum.m]], marker: 'diamond', gray: 0 },
      { label: 'опорна точка', points: [[1, fr.out.reference.m]], marker: 'square', gray: 1 },
    ], legend: 'bottom-left',
  }));
  const daa = fr.out.daa as any[];
  save('fig-5-13-daa', fr.runId, 'Класичне коригування лише складності: збіжна складність і нижня межа вікна залежно від цільового часу розв’язання', lineChart({
    xLabel: 'цільовий час розв’язання типового вузла, с', yLabel: 'нижня межа вікна Δ_min, с', xLog: true, yLog: true,
    series: [{ label: 'коригування лише складності', points: daa.map((x) => [x.targetSeconds, x.deltaMin]), marker: 'circle', gray: 0 }],
    hLines: [{ y: 40, label: 'гранична вимога 40 с' }],
  }));
}

// --- Comparison with known methods -------------------------------------------------------
const at = load('derivative-attacks');
if (at) {
  const rows = at.out.rows as any[];
  const names: Record<string, string> = {
    none: 'без захисту', 'pow-entry': 'разове доведення роботи', periodic: 'періодична переперевірка',
    'rtct-resident': 'RTCT, резидентний потік', 'rtct-resident-eq': 'резидентний, рівна вартість', rtct: 'RTCT, обидва потоки',
  };
  const style: Record<string, Partial<Series>> = {
    none: { marker: 'none', gray: 0.6, width: 3 }, 'pow-entry': { marker: 'none', gray: 0.3, dash: '1,3', width: 2 },
    periodic: { marker: 'square', gray: 0.45, dash: '6,3' }, 'rtct-resident': { marker: 'triangle', gray: 0.2, dash: '2,2' },
    'rtct-resident-eq': { marker: 'diamond', gray: 0.6 }, rtct: { marker: 'circle', gray: 0 },
  };
  const methods = [...new Set(rows.map((r) => r.method))] as string[];
  const mk = (f: (r: any) => number): Series[] => methods.map((m) => ({ label: names[m] ?? m, points: rows.filter((r) => r.method === m).map((r) => [r.channels, f(r)]), ...style[m] }));
  save('fig-5-14-eclipse-hijacked', at.runId, 'Частка перехоплених запитів жертви залежно від кількості каналів супротивника для різних методів захисту', lineChart({ xLabel: 'кількість каналів супротивника M', yLabel: 'частка перехоплених запитів', series: mk((r) => r.hijackedLookupShare), legend: 'bottom-right', yRange: [0, 1.05] }));
  save('fig-5-15-sybil-share', at.runId, 'Середня частка ідентичностей Сивілли в мережі залежно від кількості каналів супротивника', lineChart({ xLabel: 'кількість каналів супротивника M', yLabel: 'частка Сивілли серед живих вузлів', series: mk((r) => r.sybilShareNetwork), legend: 'bottom-right', yRange: [0, 0.55] }));
}

writeFileSync(join(outDir, 'index.json'), JSON.stringify(index, null, 2) + '\n');
