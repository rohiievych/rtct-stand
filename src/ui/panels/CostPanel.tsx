import { RingProgress, Table, Text } from '@mantine/core';
import { CAL, aH, kCrit, kSust, tEvict } from '../../params.ts';
import { controller, isShared } from '../sim/controller.ts';
import { useOfficial, type CapacityScaling, type CostDecomposition } from '../sim/official.ts';
import { Card, Plot, PlotFigure, Prov, fmt, plotStyle, useSim } from '../common.tsx';
import { C } from '../theme.ts';
import { SharedPoolCard, SharedVsIndependentCard } from './SharedPanel.tsx';

const W = 400;

export const CostPanel = () => {
  useSim();
  return (
    <>
      <Text size="xs" c="dimmed">
        <b>Науковий результат 2 — модель оцінювання криптоекономічної вартості атаки на рівні контролю участі.</b> Обсяги роботи сторін відносяться як k за побудовою, а потрібні одночасні потужності обслуговування — як k·a_h, із точкою зламу k_crit = 1/a_h. Стримує не обчислення, а скорочений час життя ідентичності разом із відновленням ресурсу входу.
      </Text>
      {isShared(controller.net) && (
        <Text size="xs" c="dimmed">
          За спільної перевірки потрібна одночасна потужність зростає як k/η: усі k токенів треба обчислити в одному вікні Δ.
        </Text>
      )}
      {isShared(controller.net) ? <SharedPoolCard /> : <PoolCard />}
      <SustainedLiveCard />
      <CapacityCard />
      <SharedVsIndependentCard />
      <SustainedOfficialCard />
      <ComputeCostCard />
    </>
  );
};

const PoolCard = () => {
  const ctrl = controller;
  const net = ctrl.net;
  const srv = ctrl.obs.server;
  const last = net.samples[net.samples.length - 1];
  const k = last ? last.aliveSybil : net.cfg.sybils;
  const ah = aH(ctrl.cfg.m, ctrl.cfg.lambda);
  const load = k * ah;
  const M = ctrl.cfg.channels;
  const util = srv && net.now > 0 && M > 0 ? srv.busyChannelSeconds / (M * net.now) : 0;
  return (
    <Card
      title="Пул каналів обслуговування супротивника"
      sub="одночасна потужність, якої вимагає метод"
      foot="a_h = λ·t₁(m); навантаження k ідентичностей a = k·a_h; k_crit = 1/a_h (основа, п. 6.3)."
    >
      <div style={{ display: 'flex', gap: 12, alignItems: 'center' }}>
        <RingProgress
          size={92}
          thickness={9}
          roundCaps
          sections={[{ value: Math.min(100, util * 100), color: C.sybil }]}
          label={
            <Text ta="center" size="xs" c="#efefef">
              {fmt(util * 100, 0)} %
              <br />
              <span style={{ color: '#9c9c9c', fontSize: 10 }}>канали зайняті</span>
            </Text>
          }
        />
        <div className="kv" style={{ flex: 1 }}>
          <span>каналів M</span>
          <span>{M}</span>
          <span>перевірок у черзі зараз</span>
          <span>{srv ? srv.active : '—'}</span>
          <span>ідентичностей Сивілли в мережі k</span>
          <span>{k}</span>
          <span>навантаження a = k·a_h</span>
          <span>{fmt(load, 3)}</span>
          <span>навантаження однієї чесної ідентичності a_h</span>
          <span>{fmt(ah, 5)}</span>
          <span>k_crit = 1/a_h</span>
          <span>{fmt(kCrit(ctrl.cfg.m, ctrl.cfg.lambda), 0)}</span>
        </div>
      </div>
      <Text size="xs" c="dimmed" mt={6}>
        Перевірки всіх ідентичностей надходять незалежно, і на кожну треба відповісти протягом Δ. Коли кілька перевірок збігаються в часі, M каналів можуть не встигнути: ідентичності пропускають строки, і після j* пропусків поспіль їх вилучають.
      </Text>
    </Card>
  );
};

const SustainedLiveCard = () => {
  const ctrl = controller;
  const net = ctrl.net;
  const A = net.cfg.sybils;
  const tEv = tEvict(ctrl.cfg.lambda);
  const ks = kSust(A, tEv, ctrl.cfg.tRegen);
  const rows = net.samples.map((s) => ({ t: s.time / 3600, k: s.aliveSybil }));
  return (
    <Card
      title="Ідентичності Сивілли в мережі з часом"
      sub={`пул A = ${A}; t_evict = j*/λ = ${fmt(tEv / 3600, 2)} год; t_regen = ${fmt(ctrl.cfg.tRegen / 3600, 1)} год`}
      foot="k_sust = A·t_evict/(t_evict + t_regen) — стійка кількість для ідентичностей, які супротивник не обслуговує (основа, п. 6.4)."
    >
      <PlotFigure
        deps={[ctrl.version, ctrl.fingerprint]}
        make={() =>
          Plot.plot({
            width: W,
            height: 150,
            marginLeft: 44,
            marginRight: 64,
            style: plotStyle,
            x: { label: 'час, год', domain: [0, net.cfg.horizon / 3600] },
            y: { label: 'ідентичностей', domain: [0, A * 1.05], grid: true, ticks: 4 },
            marks: [
              Plot.ruleY([A], { stroke: '#9c9c9c', strokeDasharray: '2,3' }),
              Plot.text([A], { y: (d: number) => d, frameAnchor: 'right', text: () => 'A', dx: 14, fill: '#9c9c9c' }),
              Plot.ruleY([ks], { stroke: '#efefef', strokeDasharray: '5,3' }),
              Plot.text([ks], { y: (d: number) => d, frameAnchor: 'right', text: () => 'k_sust', dx: 30, fill: '#efefef' }),
              Plot.lineY(rows, { x: 't', y: 'k', stroke: C.sybil, strokeWidth: 2 }),
              Plot.ruleY([0], { stroke: '#474747' }),
              Plot.tip(rows, Plot.pointerX({ x: 't', y: 'k', title: (d: { t: number; k: number }) => `${fmt(d.t, 2)} год: ${d.k} ідентичностей` })),
            ],
          })
        }
      />
      <Text size="xs" c="dimmed">
        За t_regen = 0 вираз дає k_sust = A: вилучення без дорогого повторного входу нічого не скорочує. RTCT скорочує час життя ідентичності; час відновлення ресурсу задає механізм допуску, і діють вони лише разом.
      </Text>
    </Card>
  );
};

const CapacityCard = () => {
  const off = useOfficial<CapacityScaling>('capacity-scaling');
  if (!off) return null;
  const d = off.data;
  const rows = d.rows.map((r) => ({ k: r.k, channels: r.channels, a: r.a }));
  const k = controller.net.samples.at(-1)?.aliveSybil ?? 0;
  return (
    <Card title="Потрібна кількість каналів залежно від кількості ідентичностей" sub="мінімальна кількість для повного обслуговування, випадковий розклад" prov={<Prov kind="run" runId={off.runId} note={`Передбачення прогону: ${off.prediction}`} />}>
      <PlotFigure
        deps={[off.runId, Math.round(k / 10)]}
        make={() =>
          Plot.plot({
            width: W,
            height: 190,
            marginLeft: 44,
            style: plotStyle,
            x: { type: 'log', label: 'ідентичностей k', grid: true, tickFormat: (d: number) => fmt(d, 0) },
            y: { type: 'log', label: 'каналів', grid: true, tickFormat: (d: number) => fmt(d, 2) },
            color: { domain: ['мінімум каналів (прогін)', 'навантаження a = k·a_h'], range: [C.ink, '#9c9c9c'], legend: true },
            marks: [
              Plot.ruleX([d.kCrit], { stroke: '#efefef', strokeDasharray: '4,3' }),
              Plot.text([d.kCrit], { x: (v: number) => v, frameAnchor: 'top', text: () => 'k_crit', dx: 22, dy: 4, fill: '#efefef' }),
              k > 0 ? Plot.ruleX([k], { stroke: C.sybil, strokeOpacity: 0.7 }) : null,
              Plot.line(rows, { x: 'k', y: 'a', stroke: () => 'навантаження a = k·a_h', strokeWidth: 1.5, strokeDasharray: '3,2' }),
              Plot.line(rows, { x: 'k', y: 'channels', stroke: () => 'мінімум каналів (прогін)', strokeWidth: 2, curve: 'step-after' }),
              Plot.dot(rows, { x: 'k', y: 'channels', fill: C.ink, r: 3 }),
              Plot.tip(rows, Plot.pointer({ x: 'k', y: 'channels', title: (r: { k: number; channels: number; a: number }) => `k = ${fmt(r.k, 0)}: каналів ${r.channels}, a = ${fmt(r.a, 2)}` })),
            ],
          })
        }
      />
      <div className="kv">
        <span>a_h</span>
        <span>{fmt(d.aH, 6)}</span>
        <span>k_crit = 1/a_h</span>
        <span>{fmt(d.kCrit, 0)}</span>
        <span>нахил асимптоти, поділений на a_h</span>
        <span>{fmt(d.slopeToAh, 3)}</span>
      </div>
      <Text size="xs" c="dimmed" mt={4}>
        Червона вертикаль — скільки ідентичностей Сивілли зараз у мережі моделі. Відношення потужностей сторін ≈ k·a_h, а не k; точка зламу й нахил — передбачення прогону, яке вимірювання могло спростувати.
      </Text>
    </Card>
  );
};

const SustainedOfficialCard = () => {
  const off = useOfficial<CostDecomposition>('cost-decomposition');
  if (!off) return null;
  const rows = off.data.sustained;
  const cur = controller.cfg.tRegen / 3600;
  return (
    <Card title="Стійка частка пулу залежно від t_regen" sub={`t_evict = ${fmt(off.data.tEvictHours, 1)} год; точки — виміряно в прогоні, лінія — вираз k_sust/A`} prov={<Prov kind="run" runId={off.runId} note={`Передбачення прогону: ${off.prediction}`} />}>
      <PlotFigure
        deps={[off.runId, cur]}
        make={() =>
          Plot.plot({
            width: W,
            height: 160,
            marginLeft: 44,
            style: plotStyle,
            x: { label: 't_regen, год', grid: true },
            y: { label: 'k_sust / A', domain: [0, 1.02], grid: true, ticks: 4 },
            marks: [
              Plot.ruleX([cur], { stroke: C.sybil, strokeOpacity: 0.7 }),
              Plot.line(rows, { x: 'tRegenHours', y: 'predictedShare', stroke: '#9c9c9c', strokeWidth: 1.5 }),
              Plot.dot(rows, { x: 'tRegenHours', y: 'measuredShare', fill: C.ink, r: 3.5 }),
              Plot.tip(rows, Plot.pointer({ x: 'tRegenHours', y: 'measuredShare', title: (r: { tRegenHours: number; measuredShare: number; predictedShare: number }) => `t_regen = ${r.tRegenHours} год\nвиміряно ${fmt(r.measuredShare, 3)}, вираз ${fmt(r.predictedShare, 3)}` })),
            ],
          })
        }
      />
      <Text size="xs" c="dimmed">
        Червона вертикаль — t_regen у поточному сценарії.
      </Text>
    </Card>
  );
};

const ComputeCostCard = () => {
  const off = useOfficial<CostDecomposition>('cost-decomposition');
  if (!off) return null;
  const d = off.data;
  return (
    <Card title="Обчислювальна складова утримання 10⁶ ідентичностей" sub="за добу, залежно від коефіцієнта оптової знижки γ" prov={<Prov kind="run" runId={off.runId} />}>
      <Table fz="xs" verticalSpacing={3} horizontalSpacing={6} className="tabular">
        <Table.Thead>
          <Table.Tr>
            <Table.Th>γ</Table.Th>
            <Table.Th ta="right">каналів</Table.Th>
            <Table.Th ta="right">оренда, USD</Table.Th>
            <Table.Th ta="right">енергія, USD</Table.Th>
            <Table.Th ta="right">разом, USD</Table.Th>
          </Table.Tr>
        </Table.Thead>
        <Table.Tbody>
          {d.compute.map((r) => (
            <Table.Tr key={r.gamma}>
              <Table.Td>{r.gamma}</Table.Td>
              <Table.Td ta="right">{fmt(r.channels, 0)}</Table.Td>
              <Table.Td ta="right">{fmt(r.rentPerDay, 1)}</Table.Td>
              <Table.Td ta="right">{fmt(r.energyPerDay, 2)}</Table.Td>
              <Table.Td ta="right">{fmt(r.totalPerDay, 1)}</Table.Td>
            </Table.Tr>
          ))}
          <Table.Tr>
            <Table.Td>сіра зона, γ = 1</Table.Td>
            <Table.Td ta="right">{fmt(d.grey.channels, 0)}</Table.Td>
            <Table.Td ta="right">{fmt(d.grey.rentPerDay, 1)}</Table.Td>
            <Table.Td ta="right">{fmt(d.grey.energyPerDay, 2)}</Table.Td>
            <Table.Td ta="right">{fmt(d.grey.rentPerDay + d.grey.energyPerDay, 1)}</Table.Td>
          </Table.Tr>
        </Table.Tbody>
      </Table>
      <Text size="xs" c="dimmed" mt={4}>
        Передбачення прогону: {off.prediction}
      </Text>
      <Text size="10px" c="dimmed" mt={4}>
        Ціна оренди p_C = {CAL.pC} USD/(канал·с), енергія e_op = {CAL.eOpCpu} Дж/оп, p_E = {CAL.pE} USD/Дж (калібрування).
      </Text>
    </Card>
  );
};
