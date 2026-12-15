import { useState } from 'react';
import { Button, Group, Table, Text } from '@mantine/core';
import { IconCalculator, IconChecks, IconMap } from '@tabler/icons-react';
import { Network, METHODS, type Method, type NetConfig } from '../../network.ts';
import { SharedNetwork, type SharedNetConfig } from '../../shared/network-shared.ts';
import { controller, toNetConfig } from '../sim/controller.ts';
import { officialRun, useOfficial, type DerivativeAttacks } from '../sim/official.ts';
import { Card, Prov, fmt, useSim } from '../common.tsx';
import { count, W } from '../words.ts';
import { METHOD_LABEL, officialScenario } from './ScenarioPanel.tsx';
import type { UiMethod } from '../sim/controller.ts';

type Summary = ReturnType<Network['summary']>;
interface Row {
  method: UiMethod;
  presence: number;
  influence: number | null; // quota-weighted share (shared check only)
  hijacked: number;
  sybilEvictions: number;
  honestEvictions: number;
  honestLoad: number;
}
const FIELDS: (keyof Summary)[] = ['sybilShareNetwork', 'victimSybilSlots', 'hijackedLookupShare', 'blockedLookupShare', 'sybilEvictions', 'honestFalseEvictions', 'honestMissRate', 'honestLoad', 'adversaryBusyChannelHours', 'entryPuzzleChannelHours'];

const pause = () => new Promise((r) => setTimeout(r, 0));

export const VerifyPanel = () => {
  useSim();
  return (
    <>
      <Card title="Відтворюваність анімації">
        <div className="kv">
          <span>відбиток конфігурації</span>
          <span className="mono">{controller.fingerprint}</span>
          <span>зерно</span>
          <span>{controller.scenario.seed}</span>
          <span>крок моделі</span>
          <span>1 с модельного часу</span>
        </div>
        <Text size="xs" c="dimmed" mt={6}>
          Модель і генератор випадкових чисел (xoshiro128**) — ті самі, що в командному рядку. Анімація просуває модель фіксованими кроками, тому стан у кожен момент не залежить від швидкості, пауз чи частоти кадрів; перехід шкалою часу перераховує модель від зерна. Анімація лише читає події моделі й не змінює її стану.
        </Text>
      </Card>
      <CompareMethods />
      <ReproduceOfficial />
    </>
  );
};

const CompareMethods = () => {
  const [rows, setRows] = useState<Row[] | null>(null);
  const [busy, setBusy] = useState(false);
  const run = async () => {
    setBusy(true);
    const out: Row[] = [];
    for (const m of METHODS) {
      await pause();
      const n = new Network(toNetConfig({ ...controller.scenario, method: m }) as NetConfig);
      n.runUntil(n.cfg.horizon);
      const r = n.summary();
      out.push({ method: m, presence: r.sybilShareNetwork, influence: null, hijacked: r.hijackedLookupShare, sybilEvictions: r.sybilEvictions, honestEvictions: r.honestFalseEvictions, honestLoad: r.honestLoad });
    }
    await pause();
    const sn = new SharedNetwork(toNetConfig({ ...controller.scenario, method: 'shared' }) as SharedNetConfig);
    sn.runUntil(sn.cfg.horizon);
    const r = sn.summary();
    out.push({ method: 'shared', presence: r.sybilShareNetwork, influence: r.influenceShare, hijacked: r.hijackedLookupShare, sybilEvictions: r.sybilEvictions, honestEvictions: r.honestFalseEvictions, honestLoad: r.honestLoad });
    setRows(out);
    setBusy(false);
  };
  return (
    <Card title="Порівняння методів захисту за параметрів поточного сценарію" sub="кожен метод — окремий повний прогін моделі з тим самим зерном">
      <Button size="xs" leftSection={<IconCalculator size={15} />} loading={busy} onClick={run} mb={6}>
        Обчислити
      </Button>
      {rows && (
        <Table fz="xs" verticalSpacing={3} horizontalSpacing={5} className="tabular">
          <Table.Thead>
            <Table.Tr>
              <Table.Th>метод</Table.Th>
              <Table.Th ta="right">частка Сивілл</Table.Th>
              <Table.Th ta="right">частка квоти Сивілл</Table.Th>
              <Table.Th ta="right">перехоплено</Table.Th>
              <Table.Th ta="right">вилучення Сивілл</Table.Th>
              <Table.Th ta="right">хибні вилу­чення</Table.Th>
            </Table.Tr>
          </Table.Thead>
          <Table.Tbody>
            {rows.map((r) => (
              <Table.Tr key={r.method}>
                <Table.Td>{METHOD_LABEL[r.method]}</Table.Td>
                <Table.Td ta="right">{fmt(r.presence)}</Table.Td>
                <Table.Td ta="right">{r.influence === null ? '—' : fmt(r.influence)}</Table.Td>
                <Table.Td ta="right">{fmt(r.hijacked)}</Table.Td>
                <Table.Td ta="right">{r.sybilEvictions}</Table.Td>
                <Table.Td ta="right">{r.honestEvictions}</Table.Td>
              </Table.Tr>
            ))}
          </Table.Tbody>
        </Table>
      )}
    </Card>
  );
};

interface Check {
  method: string;
  ok: boolean;
  diff: string[];
  browser: Summary;
  official: Record<string, number | string>;
}

const ReproduceOfficial = () => {
  const off = useOfficial<DerivativeAttacks>('derivative-attacks');
  const [checks, setChecks] = useState<Check[] | null>(null);
  const [busy, setBusy] = useState(false);
  const run = officialRun('derivative-attacks');
  if (!off || !run) return null;
  const channelsList = (run.manifest.params.channels as number[]) ?? [];
  const M = channelsList.includes(controller.scenario.channels) ? controller.scenario.channels : 1;
  const go = async () => {
    setBusy(true);
    const out: Check[] = [];
    const methods = run.manifest.params.methods as string[];
    for (const m of methods) {
      await pause();
      const method = (m === 'rtct-resident-eq' ? 'rtct-resident' : m) as Method;
      const sc = officialScenario(M, method)!;
      if (m === 'rtct-resident-eq') sc.lambdaPerHour = off.data.lambdaEqPerHour;
      const official = off.data.rows.find((r) => r.method === m && r.channels === M)!;
      const cfg = toNetConfig(sc, Number(run.manifest.params.sampleEverySeconds ?? 600)) as NetConfig;
      if (m === 'rtct-resident-eq') cfg.lambda = off.data.lambdaEqPerHour / 3600;
      const n = new Network(cfg);
      n.runUntil(cfg.horizon);
      const b = n.summary();
      const diff = FIELDS.filter((f) => {
        const x = b[f] as number;
        const y = official[f] as number;
        return Math.abs(x - y) > 1e-9 * Math.max(1, Math.abs(y));
      });
      out.push({ method: m, ok: diff.length === 0, diff, browser: b, official });
      setChecks([...out]);
    }
    setBusy(false);
  };
  const label = (m: string) => (m === 'rtct-resident-eq' ? 'RTCT: лише резидентні перевірки, частота за рівної вартості' : METHOD_LABEL[m as Method]);
  return (
    <Card title="Звірка з офіційним прогоном порівняння методів" sub={`повторення в браузері для кількості каналів M = ${M} (як у командному рядку: один прогін до кінця горизонту)`} prov={<Prov kind="run" runId={off.runId} />}>
      <Group gap={6} mb={6}>
        <Button size="xs" leftSection={<IconChecks size={15} />} loading={busy} onClick={go}>
          Перерахувати й звірити
        </Button>
        <Button
          size="xs"
          variant="default"
          leftSection={<IconMap size={15} />}
          onClick={() => {
            const m = controller.scenario.method;
            const sc = officialScenario(M, m === 'shared' ? 'rtct' : m);
            if (sc) controller.load(sc);
          }}
        >
          Показати цей сценарій на карті
        </Button>
      </Group>
      {checks && (
        <Table fz="xs" verticalSpacing={3} horizontalSpacing={5} className="tabular">
          <Table.Thead>
            <Table.Tr>
              <Table.Th>метод</Table.Th>
              <Table.Th ta="right">перехоплено: прогін / браузер</Table.Th>
              <Table.Th ta="right">збіг</Table.Th>
            </Table.Tr>
          </Table.Thead>
          <Table.Tbody>
            {checks.map((c) => (
              <Table.Tr key={c.method}>
                <Table.Td>{label(c.method)}</Table.Td>
                <Table.Td ta="right">
                  {fmt(c.official.hijackedLookupShare as number, 4)} / {fmt(c.browser.hijackedLookupShare, 4)}
                </Table.Td>
                <Table.Td ta="right" title={c.ok ? 'збігаються всі поля' : `не збігаються: ${c.diff.join(', ')}`}>
                  <Text span size="xs" fw={600} c={c.ok ? '#53c556' : '#f18a59'} style={{ whiteSpace: 'nowrap' }}>
                    {c.ok ? '✓ так' : `✗ не збігаються ${count(c.diff.length, W.field)}`}
                  </Text>
                </Table.Td>
              </Table.Tr>
            ))}
          </Table.Tbody>
        </Table>
      )}
      <Text size="xs" c="dimmed" mt={6}>
        Порівнюються {count(FIELDS.length, W.field)} підсумку з output.json прогону. Збіг означає, що модель у браузері — та сама, що дала числа дисертації.
      </Text>
    </Card>
  );
};
