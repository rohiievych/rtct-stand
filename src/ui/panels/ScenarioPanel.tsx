import { useEffect, useState } from 'react';
import { Button, Divider, Group, NumberInput, SegmentedControl, Select, Stack, Switch, Text, Tooltip } from '@mantine/core';
import type { Method } from '../../network.ts';
import { METHODS } from '../../network.ts';
import { controller, DEFAULT_SCENARIO, type Scenario, type UiMethod } from '../sim/controller.ts';
import { officialRun } from '../sim/official.ts';
import { Lbl, fmt, useSim } from '../common.tsx';
import { CAL, REF, deltaMin, t1 } from '../../params.ts';

// adversary's advantage factor at the reference point: tokens one unit channel delivers per pulse (σ = 0)
const ETA = deltaMin(REF.m, 0, REF.lambda) / t1(REF.m);
import { IconAdjustments, IconArrowBackUp, IconCheck, IconChessKnight, IconClock, IconCpu, IconEye, IconHourglass, IconListDetails, IconPresentation, IconRefresh, IconScale, IconSeedling, IconShieldOff, IconShieldCheck, IconSwords, IconTarget, IconTicket, IconUsers, IconUsersGroup, IconWaveSine, type Icon } from '@tabler/icons-react';

export const UI_METHODS: UiMethod[] = [...METHODS, 'shared'];

export const METHOD_LABEL: Record<UiMethod, string> = {
  none: 'Без захисту (відкрите членство)',
  'pow-entry': 'Разове доведення роботи під час входу',
  periodic: 'Періодичні перевірки (як у SybilControl)',
  'rtct-resident': 'RTCT: лише резидентні перевірки',
  rtct: 'RTCT: резидентні й подієві перевірки',
  shared: 'RTCT зі спільною перевіркою',
};

/** One-line explanation of each method, shown under the selector. */
export const METHOD_DESC: Record<UiMethod, string> = {
  none: 'Будь-хто входить у мережу й залишається в ній без жодних перевірок.',
  'pow-entry': 'Під час входу ідентичність один раз розв\'язує обчислювальне завдання; далі її не перевіряють.',
  periodic: 'Кожну ідентичність перевіряють через рівні проміжки часу, тож момент наступної перевірки відомий наперед.',
  'rtct-resident': `Кожну ідентичність перевіряють у випадкові моменти; на відповідь є вікно Δ. Після ${CAL.jStar} пропусків поспіль ідентичність вилучають.`,
  rtct: `Кожну ідентичність перевіряють у випадкові моменти, а також тоді, коли до неї звертаються, якщо її останнє вчасне підтвердження старше за t_valid. Після ${CAL.jStar} пропусків поспіль ідентичність вилучають.`,
  shared: `Маяк випадковості в непередбачуваний момент надсилає одну перевірку всім ідентичностям мережі одночасно; на відповідь є вікно Δ. Вплив ідентичності зважується квотою впливу — кількістю перевірок, пройдених за останні 24 год. Після ${CAL.jStar} пропусків поспіль ідентичність вилучають.`,
};

const POLICY_DESC: Record<'independent' | 'shared', Record<Scenario['policy'], string>> = {
  independent: {
    edf: 'Відповідає на кожну перевірку, яку встигає обчислити; першою — на ту, в якої раніше спливає вікно Δ.',
    grey: 'Відповідає лише тоді, коли ще один пропуск призвів би до вилучення; решту перевірок пропускає.',
  },
  shared: {
    edf: 'На кожну спільну перевірку відповідає за стільки ідентичностей, скільки встигає обчислити у вікні Δ; першими — за ідентичності поруч із жертвою.',
    grey: 'Першими відповідає за ідентичності, яким ще один пропуск приніс би вилучення, далі — за решту, поки вистачає потужності; так у мережі лишається якнайбільше ідентичностей.',
  },
};

const COMMITTEES = [
  { value: '0', label: 'без комітету' },
  { value: '7', label: '7 верифікаторів' },
  { value: '15', label: '15 верифікаторів' },
  { value: '31', label: '31 верифікатор' },
];

/** Attack scenarios of the shared-check series, on the network of the visual stand. */
const ATTACKS: { key: string; icon: Icon; label: string; tip: string; make: () => Scenario }[] = [
  {
    key: 'farm-independent',
    icon: IconTicket,
    label: 'Ферма Сивілл: незалежні перевірки',
    tip: '400 чесних вузлів, пул 400 Сивілл, розміщених випадково, 1 канал. Кожну ідентичність перевіряють окремо, у свій момент, тож один канал утримує в мережі понад сотню Сивілл.',
    make: () => ({ ...DEFAULT_SCENARIO, method: 'rtct', eclipse: 0, seed: 20261210, horizonHours: 24 }),
  },
  {
    key: 'farm-shared',
    icon: IconWaveSine,
    label: 'Ферма Сивілл: спільна перевірка',
    tip: `Та сама атака, але всі ідентичності перевіряються одночасно: один канал за вікно Δ дає лише η = ${fmt(ETA, 2)} токена, решту Сивілл вилучають.`,
    make: () => ({ ...DEFAULT_SCENARIO, method: 'shared', eclipse: 0, seed: 20261210, horizonHours: 24 }),
  },
  {
    key: 'grey-shared',
    icon: IconRefresh,
    label: 'Ротація «сіра зона» і квота впливу',
    tip: 'Супротивник із 4 каналами першими відповідає за ідентичності на межі вилучення й так утримує в мережі приблизно втричі більше ідентичностей. Квота впливу від цього не зростає: її дають лише прийняті токени, а їх за одну перевірку не більше ηM.',
    make: () => ({ ...DEFAULT_SCENARIO, method: 'shared', policy: 'grey', eclipse: 0, channels: 4, seed: 20261210, horizonHours: 24 }),
  },
  {
    key: 'eclipse-shared',
    icon: IconTarget,
    label: 'Затемнення: спільна перевірка',
    tip: `16 Сивілл поруч із жертвою, 1 канал. Супротивник першими обчислює токени найближчих до жертви Сивілл, тож перехоплення не зникає. Для повного затемнення таблиці на 8 позицій потрібно 8/η = ${fmt(8 / ETA, 2)}, тобто 2 канали.`,
    make: () => ({ ...DEFAULT_SCENARIO, method: 'shared', sybils: 16, eclipse: 16, channels: 1, seed: 20261210, horizonHours: 24 }),
  },
  {
    key: 'committee-7',
    icon: IconUsersGroup,
    label: 'Комітет із 7 верифікаторів',
    tip: '34 канали дають супротивнику близько 30 % квоти. Комітет із 7 верифікаторів часто має більшість Сивілл: він відхиляє чесні токени, і квота супротивника зростає далі.',
    make: () => ({ ...DEFAULT_SCENARIO, method: 'shared', channels: 34, committee: 7, seed: 20261210, horizonHours: 72 }),
  },
  {
    key: 'committee-31',
    icon: IconUsersGroup,
    label: 'Комітет із 31 верифікатора',
    tip: 'Та сама частка квоти супротивника, але комітет із 31 верифікатора майже ніколи не захоплюється, і вплив лишається біля межі.',
    make: () => ({ ...DEFAULT_SCENARIO, method: 'shared', channels: 34, committee: 31, seed: 20261210, horizonHours: 72 }),
  },
];

/** Scenario of the official comparison with known defences, from its manifest (no numbers typed in). */
export const officialScenario = (channels: number, method: Method): Scenario | null => {
  // derivative-attacks compares the methods of network.ts only
  const run = officialRun('derivative-attacks');
  if (!run) return null;
  const p = run.manifest.params as { honest: number; sybils: number; eclipseSybils: number; useIntervalSeconds: number; lookupIntervalSeconds: number; tRegenHours: number; horizonHours: number };
  return {
    ...DEFAULT_SCENARIO,
    method,
    honest: p.honest,
    sybils: p.sybils,
    eclipse: p.eclipseSybils,
    channels,
    useIntervalSeconds: p.useIntervalSeconds,
    lookupIntervalSeconds: p.lookupIntervalSeconds,
    tRegenHours: p.tRegenHours,
    horizonHours: p.horizonHours,
    seed: run.manifest.seed,
  };
};

export const ScenarioPanel = () => {
  useSim();
  const [s, setS] = useState<Scenario>(controller.scenario);
  useEffect(() => setS(controller.scenario), [controller.fingerprint]);
  const set = <K extends keyof Scenario>(k: K, v: Scenario[K]) => setS((x) => ({ ...x, [k]: v }));
  const changed = JSON.stringify(s) !== JSON.stringify(controller.scenario);
  const apply = (next: Scenario) => {
    controller.playing = false;
    controller.load(next);
  };
  const num = (k: keyof Scenario, icon: Icon, label: string, min: number, max: number, step = 1, desc?: string) => (
    <NumberInput size="xs" label={<Lbl icon={icon}>{label}</Lbl>} description={desc} min={min} max={max} step={step} value={s[k] as number} onChange={(v) => set(k, (typeof v === 'number' ? v : Number(v)) as never)} />
  );
  return (
    <Stack gap={8}>
      <Text fw={600} size="sm" c="#efefef">
        <Lbl icon={IconAdjustments}>Сценарій</Lbl>
      </Text>
      <Select
        size="xs"
        label={<Lbl icon={IconShieldCheck}>Метод захисту</Lbl>}
        data={UI_METHODS.map((m) => ({ value: m, label: METHOD_LABEL[m] }))}
        value={s.method}
        onChange={(v) => v && set('method', v as UiMethod)}
        allowDeselect={false}
        description={METHOD_DESC[s.method]}
        inputWrapperOrder={['label', 'input', 'description']}
      />
      <div>
        <Text size="xs" fw={500} mb={4}>
          <Lbl icon={IconChessKnight}>Стратегія супротивника</Lbl>
        </Text>
        <SegmentedControl
          size="xs"
          fullWidth
          value={s.policy}
          onChange={(v) => set('policy', v as Scenario['policy'])}
          data={[
            { value: 'edf', label: 'відповідати на все' },
            { value: 'grey', label: 'сіра зона' },
          ]}
        />
        <Text size="10px" c="dimmed" mt={3}>
          {POLICY_DESC[s.method === 'shared' ? 'shared' : 'independent'][s.policy]}
        </Text>
      </div>
      {s.method === 'shared' && (
        <Select
          size="xs"
          label={<Lbl icon={IconUsersGroup}>Комітет верифікаторів c</Lbl>}
          description="скільки верифікаторів маяк вибирає для кожного токена пропорційно до квоти впливу; вердикт ухвалює більшість"
          inputWrapperOrder={['label', 'input', 'description']}
          data={COMMITTEES}
          value={String(s.committee)}
          onChange={(v) => v !== null && set('committee', Number(v))}
          allowDeselect={false}
        />
      )}
      {num('honest', IconUsers, 'Чесні вузли', 20, 5000, 10, 'учасники мережі, які сумлінно відповідають на перевірки')}
      {num('sybils', IconTicket, 'Пул ресурсів входу A', 0, 5000, 10, 'найбільша кількість ідентичностей Сивілли одночасно: кожна займає одну одиницю ресурсу входу')}
      {num('eclipse', IconTarget, 'Сивілли поруч із жертвою', 0, 64, 1, 'скільки ідентичностей пулу супротивник розміщує поруч із жертвою, щоб заповнити її таблицю маршрутизації (затемнення)')}
      {num('channels', IconCpu, 'Канали обслуговування M', 0, 64, 1, 'скільки відповідей на перевірки супротивник може обчислювати одночасно')}
      {num('tRegenHours', IconHourglass, 'Час відновлення t_regen, год', 0, 168, 1, 'через скільки вилучена ідентичність Сивілли може повернутися в мережу: стільки триває відновлення ресурсу входу')}
      {num('horizonHours', IconClock, 'Тривалість прогону, год', 1, 72, 1, 'скільки модельного часу охоплює прогін')}
      {num('seed', IconSeedling, 'Зерно генератора', 0, 2 ** 31, 1, 'початкове число генератора випадкових чисел: однакове зерно дає однаковий перебіг')}
      <Group gap={6} mt={4} grow>
        <Button size="xs" leftSection={<IconCheck size={15} />} disabled={!changed} onClick={() => apply(s)}>
          Застосувати
        </Button>
        <Button size="xs" variant="subtle" color="gray" leftSection={<IconArrowBackUp size={15} />} disabled={!changed} onClick={() => setS(controller.scenario)}>
          Скасувати
        </Button>
      </Group>
      {controller.scenario.method === 'shared' && (
        <Switch
          size="xs"
          mt={4}
          checked={controller.slowPulse}
          onChange={(e) => controller.setSlowPulse(e.currentTarget.checked)}
          label={<Lbl icon={IconEye}>Сповільнювати вікно спільної перевірки</Lbl>}
          description="поки триває вікно Δ, модельний час сповільнюється (за швидкості ×500 — до ×4), щоб було видно одночасну перевірку всіх ідентичностей"
        />
      )}
      <Divider my={4} color="#23262b" />
      <Text size="xs" fw={600} c="#efefef">
        <Lbl icon={IconSwords}>Сценарії атак</Lbl>
      </Text>
      {ATTACKS.map((a) => (
        <Tooltip key={a.key} label={a.tip} multiline w={300} withArrow position="right">
          <Button size="xs" variant={controller.scenario.method === a.make().method && JSON.stringify(controller.scenario) === JSON.stringify(a.make()) ? 'light' : 'default'} justify="flex-start" leftSection={<a.icon size={15} />} onClick={() => apply(a.make())}>
            {a.label}
          </Button>
        </Tooltip>
      ))}
      <Divider my={4} color="#23262b" />
      <Text size="xs" fw={600} c="#efefef">
        <Lbl icon={IconListDetails}>Готові сценарії</Lbl>
      </Text>
      <Tooltip label={`${DEFAULT_SCENARIO.honest} чесних вузлів, пул ${DEFAULT_SCENARIO.sybils} Сивілл, ${DEFAULT_SCENARIO.horizonHours} год`} withArrow>
        <Button size="xs" variant="default" justify="flex-start" leftSection={<IconPresentation size={15} />} onClick={() => apply({ ...DEFAULT_SCENARIO })}>
          Наочний сценарій
        </Button>
      </Tooltip>
      <Button
        size="xs"
        variant="default"
        justify="flex-start"
        leftSection={<IconScale size={15} />}
        onClick={() => {
          const m = controller.scenario.method;
          const o = officialScenario(1, m === 'shared' ? 'rtct' : m);
          if (o) apply(o);
        }}
      >
        Як в офіційному порівнянні методів
      </Button>
      <Button size="xs" variant="default" justify="flex-start" leftSection={<IconShieldOff size={15} />} onClick={() => apply({ ...controller.scenario, method: 'none' })}>
        Та сама атака без захисту
      </Button>
      <Divider my={4} color="#23262b" />
      <Text size="10px" c="dimmed" className="mono">
        відбиток конфігурації {controller.fingerprint} · зерно {controller.scenario.seed}
        <br />m = {controller.scenario.m} біт · λ = {fmt(controller.scenario.lambdaPerHour, 3)} год⁻¹ · σ = {fmt(controller.scenario.sigma, 2)}
      </Text>
      <Text size="10px" c="dimmed">
        Перебіг детермінований: модель просувається фіксованими кроками по 1 с модельного часу, тож та сама конфігурація й зерно дають той самий перебіг за будь-якої швидкості анімації. Числа для дисертації беруться лише з офіційних прогонів з ідентифікатором.
      </Text>
    </Stack>
  );
};
