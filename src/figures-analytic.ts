// Analytic figures for chapters 2-4: curves of closed-form expressions at the calibration in params.ts.
// They carry no measured data, so captions are labelled "(аналітично)" and index.json records runId "analytic".
// node src/figures-analytic.ts [--out figures]

import { writeFileSync, mkdirSync, readFileSync, existsSync } from 'node:fs';
import { join } from 'node:path';
import { lineChart, type Series } from './plot/svg.ts';
import { CAL, REF, SECONDS_PER_HOUR, t1, epsMax, deltaMin, pFpBound, aH, kCrit, sqrtStaffing, kSust, tEvict, phi, mBoundary, mStar } from './params.ts';
import { objective } from './experiments/result3.ts';

const args = process.argv.slice(2);
const outDir = args.includes('--out') ? args[args.indexOf('--out') + 1] : 'figures';
mkdirSync(outDir, { recursive: true });
const indexPath = join(outDir, 'index.json');
const index: Record<string, { runId: string; caption: string }> = existsSync(indexPath) ? JSON.parse(readFileSync(indexPath, 'utf8')) : {};

const save = (name: string, caption: string, svg: string): void => {
  writeFileSync(join(outDir, `${name}.svg`), svg + '\n');
  index[name] = { runId: 'analytic', caption: `${caption} (аналітично)` };
  console.log(`${name}.svg <- analytic`);
};

const range = (a: number, b: number, n: number, log = false): number[] =>
  Array.from({ length: n }, (_, i) => (log ? a * (b / a) ** (i / (n - 1)) : a + ((b - a) * i) / (n - 1)));
const dec = (v: number): string => String(v).replace('.', ',');
const STY: Partial<Series>[] = [
  { gray: 0, marker: 'none' },
  { gray: 0.3, marker: 'none', dash: '6,3' },
  { gray: 0.5, marker: 'none', dash: '2,2' },
  { gray: 0.15, marker: 'none', dash: '8,3,2,3' },
];
const lam = REF.lambda;
const ref = { m: mStar(REF.sigma, lam), eps: epsMax(lam) };

// 2.1 Amdahl limit: speed-up t_solve(1)/t_solve(P) vs P.
save('fig-2-1-amdahl-limit', 'Обмеженість прискорення розв’язання завдання від паралелізму для різних значень параметра послідовності',
  lineChart({
    xLabel: 'кількість паралельних каналів P', yLabel: 'прискорення t_solve(1) / t_solve(P)', xLog: true, yLog: true, yRange: [0.8, 150],
    series: [0.01, 0.1, 0.5, 1].map((s, i) => ({ label: `σ = ${dec(s)}`, points: range(1, 1e4, 60, true).map((P) => [P, 1 / (s + (1 - s) / P)] as [number, number]), ...STY[i] })),
    legend: 'top-left',
  }));

// 2.2 p_fp vs window for several m (2.9 with latency quantile shift as in 2.17).
save('fig-2-2-pfp-vs-delta', 'Частка хибних відхилень чесних вузлів залежно від вікна відповіді для різних значень складності завдання',
  lineChart({
    xLabel: 'вікно відповіді Δ, с', yLabel: 'частка хибних відхилень p_fp', yLog: true, yRange: [1e-6, 1],
    series: [18, 20, 22, 24].map((m, i) => ({ label: `m = ${m} біт`, points: range(CAL.d0q99, 80, 120).map((d) => [d, pFpBound(d, m)] as [number, number]).filter((p) => p[1] >= 1e-6), ...STY[i] })),
    hLines: [{ y: ref.eps, label: 'ε_max' }], legend: 'top-right',
  }));

// 2.3 Delta_min vs m and the response-time cap.
save('fig-2-3-delta-min-vs-m', 'Нижня межа вікна відповіді залежно від складності завдання та гранична вимога до часу відгуку',
  lineChart({
    xLabel: 'складність m, біт', yLabel: 'нижня межа вікна Δ_min, с', yLog: true,
    series: [0, 0.5, 1].map((s, i) => ({ label: `σ = ${dec(s)}`, points: range(14, 30, 161).map((m) => [m, deltaMin(m, s, lam)] as [number, number]), ...STY[i] })),
    hLines: [{ y: CAL.deltaCap, label: 'Δ_cap' }], legend: 'top-left',
  }));

// 2.4 eps_max vs j* (2.11), at several check intensities.
save('fig-2-4-eps-vs-j', 'Припустима частка хибних відхилень на одну перевірку залежно від порогу послідовних пропусків до вилучення',
  lineChart({
    xLabel: 'поріг послідовних пропусків j*', yLabel: 'припустима частка ε_max', yLog: true,
    series: ([[1 / 600, '6'], [1 / 3600, '1'], [1 / (6 * 3600), '1/6']] as const).map(([l, txt], i) => ({
      label: `λ = ${txt} год⁻¹`,
      points: [1, 2, 3, 4, 5, 6].map((j) => [j, epsMax(l, { ...CAL, jStar: j })] as [number, number]), ...STY[i], ...{ marker: (['circle', 'square', 'triangle'] as const)[i] },
    })),
    legend: 'bottom-right',
  }));

// 2.5 Feasible band: Delta_min(m) from below and t_boot + t_solve from above, sigma = 0.
save('fig-2-5-feasible-region', 'Область значень складності та вікна відповіді, у якій одночасно виконуються обидва обмеження',
  lineChart({
    xLabel: 'складність m, біт', yLabel: 'вікно відповіді Δ, с', yLog: true, xRange: [14, 28],
    series: [
      { label: 'нижня межа Δ_min(m)', points: range(14, 28, 141).map((m) => [m, deltaMin(m, 0, lam)] as [number, number]), ...STY[0] },
      ...[5, 20].map((tb, i) => ({ label: `верхня межа t_boot + σ·t_1, t_boot = ${tb} с`, points: range(14, 28, 141).map((m) => [m, tb + 0 * t1(m)] as [number, number]), ...STY[i + 1] })),
    ],
    hLines: [{ y: CAL.deltaCap, label: 'Δ_cap' }], legend: 'top-left',
  }));

// 3.1 Required channels vs k with the break point (3.8), (3.9).
const kc = kCrit(ref.m, lam);
save('fig-3-2-breakpoint', 'Потрібна супротивнику потужність обслуговування залежно від кількості ідентичностей і точка зламу масштабування',
  lineChart({
    xLabel: 'кількість ідентичностей k', yLabel: 'потрібна кількість каналів M_res', xLog: true, yLog: true,
    series: [
      { label: 'M_res = k·a_h + z_β·√(k·a_h), z_β = 1,64', points: range(10, 1e7, 120, true).map((k) => [k, Math.max(1, sqrtStaffing(k * aH(ref.m, lam), 1.64))] as [number, number]), ...STY[0] },
      { label: 'лінійна асимптота k·a_h', points: range(10, 1e7, 120, true).map((k) => [k, k * aH(ref.m, lam)] as [number, number]), ...STY[2] },
    ],
    vLines: [{ x: kc, label: `k_crit = ${Math.round(kc)}` }], yRange: [1e-2, 2e4], legend: 'bottom-right',
  }));

// 3.2 Cost of one answer vs window for sigma > 0 and several wholesale discounts (3.3).
const sigma32 = 0.5;
save('fig-3-1-phi-vs-delta', `Вартість формування однієї відповіді залежно від вікна відповіді для різних коефіцієнтів оптової знижки, σ = ${dec(sigma32)}`,
  lineChart({
    xLabel: 'вікно відповіді Δ, с', yLabel: 'вартість відповіді φ, USD', xLog: true, yLog: true,
    series: [1, 2, 5, 10].map((g, i) => ({ label: `γ = ${g}`, points: range(sigma32 * t1(ref.m) * 1.02, 400, 120, true).map((d) => [d, phi(ref.m, d, sigma32, g)] as [number, number]), ...STY[i] })),
    legend: 'top-right',
  }));

// 3.3 Sustained share k_sust / A vs t_regen (3.13).
const tEv = tEvict(lam);
save('fig-3-3-sustained', 'Стійка частка пулу ресурсів входу залежно від часу відновлення ресурсу',
  lineChart({
    xLabel: 'час відновлення ресурсу t_regen, год', yLabel: 'стійка частка k_sust / A',
    series: [1, 3, 6].map((j, i) => {
      const te = j / lam;
      return { label: `t_evict = ${dec(te / SECONDS_PER_HOUR)} год (j* = ${j})`, points: range(0, 72, 145).map((h) => [h, kSust(1, te, h * SECONDS_PER_HOUR)] as [number, number]), ...STY[i] };
    }),
    yRange: [0, 1], legend: 'top-right',
  }));
void tEv;

// 4.1 Objective along the boundary-reduced problem, with feasibility edge.
const mb = mBoundary(0, lam);
const mStat = Math.log2((CAL.rhoMax * CAL.h1Min * Math.log10(2)) / (lam * Math.log(2)));
save('fig-4-1-objective', 'Цільова функція залежно від складності завдання та положення оптимуму на межі допустимої області',
  lineChart({
    xLabel: 'складність m, біт', yLabel: 'цільова функція J', xRange: [14, 30],
    series: [
      { label: 'J(m), допустима частина', points: range(14, mb, 120).map((m) => [m, objective(m, lam)] as [number, number]), ...STY[0] },
      { label: 'J(m), недопустима частина', points: range(mb, 30, 80).map((m) => [m, objective(m, lam)] as [number, number]), ...STY[1] },
      { label: `реалізовний оптимум m* = ${ref.m}`, points: [[ref.m, objective(ref.m, lam)]], marker: 'circle', gray: 0 },
      { label: `стаціонарна точка, m = ${dec(Math.round(mStat * 100) / 100)} (недопустима)`, points: [[mStat, objective(mStat, lam)]], marker: 'square', gray: 0.5 },
    ],
    vLines: [{ x: mb, label: `межа, m = ${dec(Math.round(mb * 100) / 100)}` }],
    legend: 'bottom-left',
  }));

writeFileSync(indexPath, JSON.stringify(index, null, 2) + '\n');
