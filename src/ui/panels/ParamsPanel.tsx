import { useEffect, useState } from 'react';
import { Button, Group, Slider, Text, ThemeIcon } from '@mantine/core';
import { CAL, aH, deltaMin, detectionProbability, epsMax, kCrit, mBoundary, pFpBound, t1, tEvict, tValidMin } from '../../params.ts';
import { objective } from '../../experiments/result3.ts';
import { controller } from '../sim/controller.ts';
import { useOfficial, type FeasibleRegion } from '../sim/official.ts';
import { Card, Lbl, Plot, PlotFigure, Prov, fmt, fmtExp, plotStyle, useSim } from '../common.tsx';
import { IconActivity, IconArrowsSplit, IconCheck, IconPuzzle } from '@tabler/icons-react';
import { C } from '../theme.ts';

const W = 400;
const LAMBDA_MIN = 1 / 24;
const LAMBDA_MAX = 60;
const toLambda = (u: number) => LAMBDA_MIN * (LAMBDA_MAX / LAMBDA_MIN) ** u;
const toU = (l: number) => Math.log(l / LAMBDA_MIN) / Math.log(LAMBDA_MAX / LAMBDA_MIN);

export const ParamsPanel = () => {
  useSim();
  const sc = controller.scenario;
  const [m, setM] = useState(sc.m);
  const [lph, setL] = useState(sc.lambdaPerHour);
  const [sigma, setSigma] = useState(sc.sigma);
  useEffect(() => {
    setM(controller.scenario.m);
    setL(controller.scenario.lambdaPerHour);
    setSigma(controller.scenario.sigma);
  }, [controller.fingerprint]);
  const lambda = lph / 3600;
  const dMin = deltaMin(m, sigma, lambda);
  const ah = aH(m, lambda);
  const g1 = dMin <= CAL.deltaCap;
  const g2 = ah <= CAL.rhoMax;
  const applied = m === sc.m && lph === sc.lambdaPerHour && sigma === sc.sigma;
  return (
    <>
      <Text size="xs" c="dimmed">
        <b>Науковий результат 3 — метод адаптивного налаштування параметрів перевірки участі.</b> Він налаштовує спільно θ = (m, λ, Δ). Параметри зв'язані: m задає час розв'язання, той — найменше допустиме вікно Δ_min, а вікно — швидкість виявлення. Оптимальне вікно притискається до нижньої межі Δ* = Δ_min(m, σ), тому задача зводиться до площини (λ, m), а оптимум лежить на межі допустимої області (основа, пп. 7.3–7.4).
      </Text>
      <Card title="Трійка параметрів θ" sub="перерахунок за замкненими виразами калібрування">
        <Text size="xs" fw={500} mb={4}>
          <Lbl icon={IconPuzzle}>Складність завдання m = {fmt(m, 2)} біт</Lbl>
        </Text>
        <Slider size="sm" min={16} max={28} step={0.5} value={m} onChange={setM} label={(v) => `${v} біт`} marks={[{ value: 16, label: '16' }, { value: 22, label: '22' }, { value: 28, label: '28' }]} mb={34} />
        <Text size="xs" fw={500} mb={4}>
          <Lbl icon={IconActivity}>Інтенсивність перевірок λ = {fmt(lph, 3)} год⁻¹ (у середньому раз на {fmt(60 / lph, 1)} хв)</Lbl>
        </Text>
        <Slider
          size="sm"
          min={0}
          max={1}
          step={0.005}
          value={toU(lph)}
          onChange={(u) => setL(Math.round(toLambda(u) * 1000) / 1000)}
          label={(u) => `${fmt(toLambda(u), 3)} год⁻¹`}
          marks={[1 / 24, 1, 10, 60].map((v) => ({ value: toU(v), label: v < 1 ? '1/доба' : `${v}/год` }))}
          mb={34}
        />
        <Text size="xs" fw={500} mb={4}>
          <Lbl icon={IconArrowsSplit}>Частка, що не паралелиться, σ = {fmt(sigma, 2)}</Lbl>
        </Text>
        <Slider size="sm" min={0} max={1} step={0.05} value={sigma} onChange={setSigma} label={(v) => fmt(v, 2)} marks={[{ value: 0, label: '0' }, { value: 0.5, label: '0,5' }, { value: 1, label: '1' }]} mb={34} />
        <div className="kv">
          <span>t₁(m), с</span>
          <span>{fmt(t1(m), 3)}</span>
          <span>Δ* = Δ_min(m, σ), с</span>
          <span>{fmt(dMin, 2)}</span>
          <span>ε_max</span>
          <span>{fmtExp(epsMax(lambda), 2)}</span>
          <span>межа p_fp за Δ*, σ = 0</span>
          <span>{sigma === 0 ? fmtExp(pFpBound(dMin, m), 2) : '—'}</span>
          <span>a_h = λ·t₁(m)</span>
          <span>{fmtExp(ah, 3)}</span>
          <span>k_crit = 1/a_h</span>
          <span>{fmt(kCrit(m, lambda), 0)}</span>
          <span>t_evict = j*/λ, год</span>
          <span>{fmt(tEvict(lambda) / 3600, 2)}</span>
          <span>t_valid ≥ t₁/ρ_max, с</span>
          <span>{fmt(tValidMin(m), 1)}</span>
          <span>імовірність виявлення за 6 год</span>
          <span>{fmt(detectionProbability(lambda, 6 * 3600, CAL.jStar), 4)}</span>
          <span>цільова функція J(θ), одиничні ваги</span>
          <span>{fmt(objective(m, lambda), 3)}</span>
        </div>
        <Group gap={6} mt={8}>
          <Constraint ok={g1} text={`Δ_min ≤ ${CAL.deltaCap} с — вимога до часу відгуку`} />
          <Constraint ok={g2} text={`a_h ≤ ρ_max = ${CAL.rhoMax} — бюджет завантаження чесного вузла`} />
        </Group>
        <Group gap={6} mt={10}>
          <Button size="xs" leftSection={<IconCheck size={15} />} disabled={applied} onClick={() => controller.load({ ...controller.scenario, m, lambdaPerHour: lph, sigma })}>
            Застосувати θ до моделі мережі
          </Button>
          <Text size="10px" c="dimmed">
            модель перезапуститься з тим самим зерном
          </Text>
        </Group>
      </Card>
      <FeasibleCard m={m} lph={lph} sigma={sigma} />
    </>
  );
};

const Constraint = ({ ok, text }: { ok: boolean; text: string }) => (
  <Group gap={6} wrap="nowrap">
    <ThemeIcon size={16} radius="xl" color={ok ? 'green' : 'red'} variant="light">
      <span style={{ fontSize: 10 }}>{ok ? '✓' : '✗'}</span>
    </ThemeIcon>
    <Text size="xs" c={ok ? '#c9c9c9' : '#f18a59'}>
      {text}: {ok ? 'виконано' : 'порушено'}
    </Text>
  </Group>
);

const FeasibleCard = ({ m, lph, sigma }: { m: number; lph: number; sigma: number }) => {
  const off = useOfficial<FeasibleRegion>('feasible-region');
  if (!off) return null;
  const d = off.data;
  const map = d.map.filter((r) => r.mMaxFeasible !== null);
  const pts = [
    { l: d.optimum.lambdaPerHour, m: d.optimum.m, who: 'оптимум (прогін)' },
    { l: d.reference.lambdaPerHour, m: d.reference.m, who: 'опорна точка' },
    { l: lph, m, who: 'обране θ' },
  ];
  const boundary = Array.from({ length: 60 }, (_, i) => {
    const l = LAMBDA_MIN * (LAMBDA_MAX / LAMBDA_MIN) ** (i / 59);
    return { l, m: mBoundary(sigma, l / 3600) };
  });
  return (
    <Card
      title="Область допустимих режимів у площині (λ, m)"
      sub="σ = 0; нижче межі — допустимо; оптимум J(θ) — на межі"
      prov={<Prov kind="run" runId={off.runId} note={`Передбачення прогону: ${off.prediction}`} />}
      foot={sigma !== 0 ? "Пунктир — межа вимоги до часу відгуку для обраного σ." : null}
    >
      <PlotFigure
        deps={[off.runId, m, lph, sigma]}
        make={() =>
          Plot.plot({
            width: W,
            height: 220,
            marginLeft: 44,
            style: plotStyle,
            x: { type: 'log', label: 'λ, год⁻¹', grid: true, domain: [LAMBDA_MIN, LAMBDA_MAX], ticks: [0.05, 0.1, 0.2, 0.5, 1, 2, 5, 10, 20, 50], tickFormat: (d: number) => fmt(d, 2) },
            y: { label: 'm, біт', grid: true, domain: [14, 30] },
            color: { domain: ['оптимум (прогін)', 'опорна точка', 'обране θ'], range: [C.ok, '#9c9c9c', C.ink], legend: true },
            marks: [
              Plot.areaY(map, { x: 'lambdaPerHour', y1: 14, y2: 'mMaxFeasible', fill: C.ok, fillOpacity: 0.1 }),
              Plot.line(map, { x: 'lambdaPerHour', y: 'mMaxFeasible', stroke: '#efefef', strokeWidth: 1.5 }),
              sigma !== 0 ? Plot.line(boundary, { x: 'l', y: 'm', stroke: '#efefef', strokeDasharray: '4,3', strokeOpacity: 0.6 }) : null,
              Plot.dot(pts, { x: 'l', y: 'm', fill: 'who', r: 5, stroke: '#141619', strokeWidth: 1.5 }),
              Plot.tip(pts, Plot.pointer({ x: 'l', y: 'm', title: (p: { l: number; m: number; who: string }) => `${p.who}\nλ = ${fmt(p.l, 3)} год⁻¹, m = ${fmt(p.m, 2)} біт` })),
            ],
          })
        }
      />
      <div className="kv">
        <span>оптимум: m, λ</span>
        <span>
          {fmt(d.optimum.m, 2)} біт, {fmt(d.optimum.lambdaPerHour, 3)} год⁻¹
        </span>
        <span>Δ_min в оптимумі, с</span>
        <span>{fmt(d.optimum.dMin, 2)}</span>
        <span>на межі вимоги до часу відгуку</span>
        <span>{d.optimum.atResponseTimeBoundary ? 'так' : 'ні'}</span>
        <span>J в оптимумі / найкраща внутрішня точка</span>
        <span>
          {fmt(d.optimum.J, 3)} / {fmt(d.bestInterior.J, 3)}
        </span>
        <span>безумовна стаціонарна точка m, біт</span>
        <span>
          {fmt(d.mStat, 2)} (Δ_min = {fmt(d.deltaMinAtMStat, 0)} с)
        </span>
      </div>
    </Card>
  );
};
