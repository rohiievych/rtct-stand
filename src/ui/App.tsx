import { useState } from 'react';
import { Button, Group, ScrollArea, Select, Slider, Stack, Tabs, Text, Title, Tooltip } from '@mantine/core';
import { controller, isShared, type SharedSample } from './sim/controller.ts';
import { TopologyView } from './topology/TopologyView.tsx';
import { Plot, PlotFigure, fmt, plotStyle, useSim } from './common.tsx';
import { ScenarioPanel } from './panels/ScenarioPanel.tsx';
import { MethodPanel } from './panels/MethodPanel.tsx';
import { CostPanel } from './panels/CostPanel.tsx';
import { ParamsPanel } from './panels/ParamsPanel.tsx';
import { NodePanel } from './panels/NodePanel.tsx';
import { VerifyPanel } from './panels/VerifyPanel.tsx';
import { C } from './theme.ts';
import { CAL } from '../params.ts';
import { IconClockHour4, IconGauge, IconPlayerPause, IconPlayerPlay, IconPlayerTrackNext, IconRotateClockwise } from '@tabler/icons-react';

const SUBTITLE = 'Протидія атакам типу Сивілли на рівні контролю участі випадковими часовими челендж-токенами';
const SPEEDS = [1, 5, 10, 50, 100, 500, 1000, 5000].map((v) => ({ label: `×${v}`, value: String(v) }));

/** Model time as h:mm:ss. */
const clock = (t: number): string => {
  const h = Math.floor(t / 3600);
  const m = Math.floor((t % 3600) / 60);
  const sec = Math.floor(t % 60);
  return `${h}:${String(m).padStart(2, '0')}:${String(sec).padStart(2, '0')}`;
};

export const App = () => {
  useSim();
  const [tab, setTab] = useState<string | null>('method');
  const [speedOpen, setSpeedOpen] = useState(false);
  const net = controller.net;
  return (
    <div className="app">
      <header className="header">
        <div style={{ minWidth: 0, flex: '1 1 0', overflow: 'hidden' }}>
          <Title order={4} c="#efefef" style={{ lineHeight: 1.2 }}>
            Стенд RTCT
          </Title>
          <Tooltip label={SUBTITLE} withArrow openDelay={300} multiline maw={420}>
            <Text size="xs" c="dimmed" truncate>
              {SUBTITLE}
            </Text>
          </Tooltip>
        </div>
        <Group gap={8} wrap="nowrap">
          <Button size="sm" w={136} variant={controller.playing ? 'default' : 'filled'} disabled={net.done} leftSection={controller.playing ? <IconPlayerPause size={17} /> : <IconPlayerPlay size={17} />} onClick={() => controller.setPlaying(!controller.playing)}>
            {controller.playing ? 'Пауза' : 'Запустити'}
          </Button>
          <Tooltip label={`Просунути модель на одне вікно відповіді Δ = ${fmt(controller.window, 2)} с`} withArrow>
            <Button size="sm" variant="default" leftSection={<IconPlayerTrackNext size={17} />} disabled={net.done} onClick={() => controller.stepBy(controller.window)}>
              Крок Δ
            </Button>
          </Tooltip>
          <Tooltip label="Почати прогін спочатку з тим самим зерном" withArrow>
            <Button size="sm" variant={net.done ? 'filled' : 'default'} leftSection={<IconRotateClockwise size={17} />} onClick={() => { controller.seek(0); controller.setPlaying(true); }}>
              Перезапустити
            </Button>
          </Tooltip>
        </Group>
        <div className="header-sep" />
        <Tooltip label="Швидкість: скільки секунд модельного часу минає за одну секунду" withArrow openDelay={300} disabled={speedOpen}>
          <Select
            size="sm"
            w={118}
            aria-label="Швидкість"
            leftSection={<IconGauge size={17} />}
            data={SPEEDS}
            value={String(controller.speed)}
            onChange={(v) => v && controller.setSpeed(Number(v))}
            allowDeselect={false}
            checkIconPosition="right"
            maxDropdownHeight={400}
            onDropdownOpen={() => setSpeedOpen(true)}
            onDropdownClose={() => setSpeedOpen(false)}
            comboboxProps={{ width: 118, position: 'bottom-end' }}
            styles={{ input: { fontWeight: 600 } }}
          />
        </Tooltip>
        <div className="header-sep" />
        <Tooltip label="Модельний час / тривалість прогону" withArrow>
          <Group gap={8} wrap="nowrap" className="tabular" style={{ cursor: 'default' }}>
            <IconClockHour4 size={18} color="#9c9c9c" />
            <Text size="md" fw={600} c="#efefef" className="mono" style={{ lineHeight: 1 }}>
              {clock(net.now)}
            </Text>
            <Text size="xs" c="dimmed" className="mono" style={{ lineHeight: 1 }}>
              / {clock(net.cfg.horizon)}
            </Text>
          </Group>
        </Tooltip>
      </header>
      <div className="body">
        <aside className="side">
          <ScenarioPanel />
        </aside>
        <main className="center">
          <StatStrip />
          <TopologyView />
          <Timeline />
        </main>
        <aside className="aside">
          <Tabs value={tab} onChange={setTab} variant="outline" style={{ display: 'flex', flexDirection: 'column', minHeight: 0, flex: 1 }}>
            <Tabs.List px={8} pt={8} grow>
              <TabLabel value="method" top="Науковий результат 1" main="Метод" tip="Науковий результат 1: метод протидії атакам типу Сивілли на рівні контролю участі — як модель виконує чотири властивості перевірки участі" />
              <TabLabel value="cost" top="Науковий результат 2" main="Вартість" tip="Науковий результат 2: модель оцінювання криптоекономічної вартості атаки — потрібні потужності супротивника і що насправді стримує атаку" />
              <TabLabel value="params" top="Науковий результат 3" main="Параметри" tip="Науковий результат 3: метод адаптивного налаштування параметрів перевірки участі — спільне налаштування θ = (m, λ, Δ)" />
              <TabLabel value="node" top="вибраний" main="Вузол" tip="Перевірки, вердикти й таблиця маршрутизації вузла, вибраного на карті" />
              <TabLabel value="verify" top="з прогоном" main="Звірка" tip="Відтворюваність і звірка моделі в браузері з офіційним прогоном" />
            </Tabs.List>
            <ScrollArea style={{ flex: 1 }} type="auto" scrollbars="y">
              <Stack p="sm" gap="sm">
                {tab === 'method' && <MethodPanel />}
                {tab === 'cost' && <CostPanel />}
                {tab === 'params' && <ParamsPanel />}
                {tab === 'node' && <NodePanel />}
                {tab === 'verify' && <VerifyPanel />}
              </Stack>
            </ScrollArea>
          </Tabs>
        </aside>
      </div>
    </div>
  );
};

const TabLabel = ({ value, top, main, tip }: { value: string; top: string; main: string; tip: string }) => (
  <Tooltip label={tip} multiline w={260} withArrow openDelay={400}>
    <Tabs.Tab value={value} px={10} py={5}>
      <div style={{ lineHeight: 1.15, textAlign: 'center' }}>
        <div style={{ fontSize: 10, color: '#9c9c9c' }}>{top}</div>
        <div>{main}</div>
      </div>
    </Tabs.Tab>
  </Tooltip>
);

const Stat = ({ label, value, color, hint, small }: { label: string; value: string; color?: string; hint: string; small?: boolean }) => (
  <Tooltip label={hint} multiline w={280} withArrow>
    <div style={{ padding: '6px 12px', borderRight: '1px solid #23262b', minWidth: 0 }}>
      <Text size="10px" c="dimmed" lineClamp={2} title={label} style={{ minHeight: 26, lineHeight: 1.25 }}>
        {color && <span className="legend-swatch" style={{ background: color, width: 8, height: 8 }} />}
        {label}
      </Text>
      <Text size={small ? 'md' : 'lg'} fw={600} c="#efefef" className="tabular" truncate="end" style={{ lineHeight: small ? 1.55 : 1.2 }}>
        {value}
      </Text>
    </div>
  </Tooltip>
);

const ago = (s: number): string => (s < 60 ? `${fmt(s, 0)} с тому` : s < 3600 ? `${fmt(s / 60, 0)} хв тому` : `${fmt(s / 3600, 1)} год тому`);

const StatStrip = () => {
  useSim();
  const net = controller.net;
  const last = net.samples[net.samples.length - 1];
  const s = controller.stats;
  const hij = net.lookups ? net.hijacked / net.lookups : 0;
  if (isShared(net)) {
    const p = net.lastPulse;
    const open = p !== null && net.now - p.time < net.windowSeconds;
    const alive = net.nodes.reduce((a, n) => a + (n.alive && n.sybil ? 1 : 0), 0);
    const aliveH = net.nodes.reduce((a, n) => a + (n.alive && !n.sybil ? 1 : 0), 0);
    return (
      <div style={{ display: 'grid', gridTemplateColumns: 'repeat(5, minmax(0, 1fr)) minmax(0, 1.4fr)', borderBottom: '1px solid #23262b', background: '#0f1114' }}>
        <Stat label="Сивілли в мережі / пул A" value={`${alive} / ${net.cfg.sybils}`} color={C.sybil} hint="Скільки ідентичностей Сивілли зараз у мережі і скільки їх може бути найбільше (пул ресурсів входу A)." />
        <Stat label="Частка Сивілл у мережі" value={pct(alive / Math.max(1, alive + aliveH))} color={C.sybil} hint="Частка ідентичностей Сивілли серед усіх ідентичностей, що зараз у мережі (за правилом «одна ідентичність — один голос» це й була б частка впливу)." />
        <Stat label="Квота впливу Сивілл" value={pct(net.influence)} color={C.sybil} hint={`Частка квоти впливу, що належить ідентичностям Сивілли. Квота ідентичності — кількість спільних перевірок, які вона пройшла за останні 24 год; за квотою зважують голоси й вибирають комітети. Межа твердження 3.1: ηM / (ηM + (1 − ε)·k_h), де ηM = ${fmt(net.capacityPerPulse, 1)} токена за перевірку.`} />
        <Stat label="Перехоплені запити жертви" value={pct(hij)} color="#9887ef" hint="Частка пошукових запитів жертви, на які від початку прогону відповіли ідентичності Сивілли. Запис таблиці використовують лише з токеном останньої завершеної спільної перевірки." />
        <Stat label="Вилучення Сивілл / хибні" value={`${s.sybilEvictions} / ${s.honestEvictions}`} hint={`Скільки разів від початку прогону вилучено ідентичності Сивілли і скільки разів помилково вилучено чесний вузол (після ${CAL.jStar} пропусків поспіль). Чесний вузол одразу повертається з нульовою квотою.`} />
        <Stat
          label={open ? 'Триває спільна перевірка' : 'Остання спільна перевірка'}
          value={p ? (open ? `№${p.index} · ${fmt(Math.max(0, net.windowSeconds - (net.now - p.time)), 1)} с` : `№${p.index} · ${ago(net.now - p.time)}`) : 'ще не було'}
          color={C.resident}
          small
          hint="Маяк випадковості надсилає одну перевірку всім ідентичностям мережі в непередбачуваний момент (у середньому раз на годину). Під час перевірки показано, скільки секунд вікна Δ лишилося. Момент наступної перевірки не відомий нікому, тож стенд його не показує."
        />
      </div>
    );
  }
  return (
    <div style={{ display: 'grid', gridTemplateColumns: 'repeat(6, minmax(0, 1fr))', borderBottom: '1px solid #23262b', background: '#0f1114' }}>
      <Stat label="Сивілли в мережі / пул A" value={last ? `${last.aliveSybil} / ${net.cfg.sybils}` : '—'} color={C.sybil} hint="Скільки ідентичностей Сивілли зараз у мережі і скільки їх може бути найбільше (пул ресурсів входу A)." />
      <Stat label="Частка Сивілл у мережі" value={last ? pct(last.aliveSybil / Math.max(1, last.aliveSybil + last.aliveHonest)) : '—'} color={C.sybil} hint="Частка ідентичностей Сивілли серед усіх ідентичностей, що зараз у мережі." />
      <Stat label="Сивілли в таблиці жертви" value={last ? `${last.victimSybilSlots} з ${net.cfg.bucket}` : '—'} color={C.victim} hint={`Скільки з ${net.cfg.bucket} записів таблиці маршрутизації жертви займають ідентичності Сивілли. Усі ${net.cfg.bucket} — повне затемнення.`} />
      <Stat label="Перехоплені запити жертви" value={pct(hij)} color="#9887ef" hint="Частка пошукових запитів жертви, на які від початку прогону відповіли ідентичності Сивілли." />
      <Stat label="Вилучення Сивілл" value={String(s.sybilEvictions)} hint={`Скільки разів від початку прогону ідентичності Сивілли вилучено після ${CAL.jStar} пропусків поспіль.`} />
      <Stat label="Хибні вилучення" value={String(s.honestEvictions)} hint={`Скільки разів від початку прогону чесний вузол помилково вилучено після ${CAL.jStar} пропусків поспіль. У моделі такий вузол одразу повертається.`} />
    </div>
  );
};

const SERIES = ['частка Сивілл у мережі', 'частка таблиці жертви, зайнята Сивіллами', 'частка перехоплених запитів жертви'];
const SERIES_SHARED = ['частка Сивілл у мережі', 'квота впливу Сивілл', 'частка перехоплених запитів жертви'];
const pct = (x: number): string => (Number.isFinite(x) ? `${fmt(100 * x, 1)} %` : '—');

const Timeline = () => {
  useSim();
  const net = controller.net;
  const horizonH = net.cfg.horizon / 3600;
  const s = net.samples;
  const shared = isShared(net);
  const names = shared ? SERIES_SHARED : SERIES;
  const rows = s.flatMap((x) => {
    const t = x.time / 3600;
    return [
      { t, v: x.aliveSybil / Math.max(1, x.aliveSybil + x.aliveHonest), s: names[0] },
      { t, v: shared ? (x as SharedSample).influence : x.victimSybilSlots / net.cfg.bucket, s: names[1] },
      { t, v: x.hijackedShare, s: names[2] },
    ];
  });
  const pulses = shared ? net.pulses.map((p) => p.time / 3600) : [];
  const nowH = net.now / 3600;
  return (
    <div style={{ borderTop: '1px solid #23262b', background: '#0f1114', padding: '6px 14px 10px' }}>
      <Text size="xs" c="dimmed" mb={2}>
        Перебіг атаки в часі{shared && <span style={{ color: C.resident }}> · риски внизу — спільні перевірки</span>}
      </Text>
      <PlotFigure
        deps={[controller.version, net]}
        make={() =>
          Plot.plot({
            width: Math.max(400, (document.querySelector('.center') as HTMLElement | null)?.clientWidth ?? 800) - 28,
            height: 104,
            marginLeft: 34,
            marginRight: 16,
            marginBottom: 22,
            style: plotStyle,
            x: { domain: [0, horizonH], label: null, tickFormat: (d: number) => `${d} год` },
            y: { domain: [0, 1], label: null, ticks: 3, grid: true, tickFormat: (d: number) => `${d * 100} %` },
            color: { domain: names, range: [C.sybil, shared ? '#f0a0a0' : C.victim, '#9887ef'], legend: true },
            marks: [
              Plot.ruleX(pulses, { x: (d: number) => d, y1: 0, y2: 0.08, stroke: C.resident, strokeWidth: 1.5 }),
              Plot.ruleX([nowH], { stroke: '#efefef', strokeOpacity: 0.35 }),
              Plot.lineY(rows, { x: 't', y: 'v', z: 's', stroke: 's', strokeWidth: 2 }),
              Plot.ruleY([0], { stroke: '#474747' }),
              Plot.tip(rows, Plot.pointerX({ x: 't', y: 'v', z: 's', stroke: 's', title: (d: { t: number; v: number; s: string }) => `${d.s}\n${fmt(d.t, 2)} год: ${pct(d.v)}` })),
            ],
          })
        }
      />
      <Slider
        mt={-4}
        size="xs"
        min={0}
        max={horizonH}
        step={1 / 60}
        value={nowH}
        label={(v) => `${fmt(v, 2)} год`}
        onChange={(v) => {
          controller.playing = false;
          controller.seek(v * 3600);
        }}
        styles={{ root: { marginLeft: 34, marginRight: 16 } }}
      />
    </div>
  );
};
