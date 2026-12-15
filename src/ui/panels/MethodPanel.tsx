import { Text, Timeline } from '@mantine/core';
import { CAL, epsMax, phi } from '../../params.ts';
import { controller, isShared } from '../sim/controller.ts';
import { CommitteeCard, CommitteeOfficialCard, PulseTokensCard, QuotaCard, SharedStepsCard } from './SharedPanel.tsx';
import { Card, Plot, PlotFigure, fmt, fmtExp, plotStyle, useSim } from '../common.tsx';
import { count, plural } from '../words.ts';
import { C } from '../theme.ts';

const W = 400;

export const MethodPanel = () => {
  useSim();
  const ctrl = controller;
  const s = ctrl.stats;
  const cfg = ctrl.cfg;
  const checks = cfg.method !== 'none' && cfg.method !== 'pow-entry';
  if (isShared(ctrl.net)) {
    return (
      <>
        <Text size="xs" c="dimmed">
          <b>Науковий результат 1 — метод протидії атакам типу Сивілли на рівні контролю участі.</b> Тут перевірка спільна: маяк випадковості перевіряє всі ідентичності мережі в один непередбачуваний момент, а вплив ідентичності зважується квотою — кількістю пройдених перевірок. Тоді кількість ідентичностей, які супротивник утримує, і його вплив обмежені не сумарною роботою, а одночасною потужністю: за одне вікно Δ його канали обчислюють не більше ηM токенів.
        </Text>
        <SharedStepsCard />
        <PulseTokensCard />
        <QuotaCard />
        <CommitteeCard />
        {ctrl.net.cfg.committee > 0 && <CommitteeOfficialCard />}
        <UnpredictabilityCard />
        <DeadlineCard />
        <CostCard />
      </>
    );
  }
  return (
    <>
      <Text size="xs" c="dimmed">
        <b>Науковий результат 1 — метод протидії атакам типу Сивілли на рівні контролю участі.</b> Ідентичність підтверджує участь, відповідаючи на перевірки. Чотири властивості перевірки участі: непередбачуваність моменту, жорстко обмежений строк відповіді, повторювані витрати (три властивості стримування) і своєчасність за локальним відліком верифікатора (властивість здійсненності). Нижче видно, як кожна з них діє в поточному прогоні моделі.
      </Text>
      {!checks && (
        <Card title="У цьому сценарії повторних перевірок немає">
          <Text size="xs" c="dimmed">
            Обраний метод захисту не перевіряє ідентичності після входу, тому супротивник утримує їх без жодних витрат. Оберіть у сценарії метод RTCT, щоб побачити, як працюють перевірки.
          </Text>
        </Card>
      )}
      <Card title="Як проходить перевірка" sub="кроки перевірки й лічильники від початку прогону">
        <Timeline active={5} bulletSize={14} lineWidth={2} color="gray">
          <Timeline.Item title={<Text size="xs" fw={600}>Перевірку призначено в непередбачуваний момент</Text>}>
            <Text size="xs" c="dimmed">
              резидентних: <b style={{ color: C.resident }}>{s.residentChecks}</b> (кожній ідентичності у випадкові моменти, у середньому λ = {fmt(cfg.lambda * 3600, 3)} на год) · подієвих: <b style={{ color: C.event }}>{s.eventChecks}</b> (коли ідентичність використовують), з них через пошукові запити жертви {s.victimEventChecks}
            </Text>
          </Timeline.Item>
          <Timeline.Item title={<Text size="xs" fw={600}>Ідентичність розв'язує завдання складності m і надсилає токен-відповідь</Text>}>
            <Text size="xs" c="dimmed">
              m = {cfg.m} біт: 2^m = {fmtExp(2 ** cfg.m)} операцій, тобто t₁(m) = {fmt(ctrl.t1, 2)} с на найменшій допустимій швидкості h_min; частка, що не паралелиться, σ = {fmt(cfg.sigma, 2)}
            </Text>
          </Timeline.Item>
          <Timeline.Item title={<Text size="xs" fw={600}>Верифікатор чекає не довше за вікно відповіді Δ за власним годинником</Text>}>
            <Text size="xs" c="dimmed">
              Δ = {fmt(ctrl.window, 2)} с · записів «перевірка — момент видачі», що чекають відповіді, зараз {ctrl.obs.openCount}, найбільше {ctrl.obs.openPeak}
            </Text>
          </Timeline.Item>
          <Timeline.Item title={<Text size="xs" fw={600}>Вердикт: вчасно або пропуск</Text>}>
            <Text size="xs" c="dimmed">
              вчасно: чесні {s.honestOk}, Сивілли {s.sybilOk} · пропуски: чесні {s.honestMiss}, Сивілли {s.sybilMiss}
            </Text>
          </Timeline.Item>
          <Timeline.Item title={<Text size="xs" fw={600}>Санкція: після j* = {CAL.jStar} {plural(CAL.jStar, ['пропуску', 'пропусків', 'пропусків'])} поспіль ідентичність вилучають</Text>}>
            <Text size="xs" c="dimmed">
              вилучено Сивілл {s.sybilEvictions} · хибно вилучено чесних {s.honestEvictions}
            </Text>
          </Timeline.Item>
          <Timeline.Item title={<Text size="xs" fw={600}>Повторний вхід — не раніше ніж через t_regen</Text>}>
            <Text size="xs" c="dimmed">
              t_regen = {fmt(cfg.tRegen / 3600, 1)} год (відновлення ресурсу входу) · повторних входів {s.joins}
            </Text>
          </Timeline.Item>
        </Timeline>
      </Card>
      <UnpredictabilityCard />
      <DeadlineCard />
      <Card title="Своєчасність за локальним відліком верифікатора" sub="властивість здійсненності: перші дві властивості працюють без спільного годинника">
        <Text size="xs" c="dimmed">
          Верифікатор запам'ятовує лише пару «ідентифікатор перевірки — момент видачі» і забуває її через Δ; спільний годинник не потрібен, тому зсув годинників вузлів на вердикт не впливає. Пам'ять верифікатора обмежена вікном: зараз {count(ctrl.obs.openCount, ['запис', 'записи', 'записів'])}, найбільше за прогін — {ctrl.obs.openPeak}. Вердикт невіддільний: інший вузол не може перевірити, що відповідь запізнилася, тому глобальні списки вилучених з вердиктів не будуються (основа, п. 5.5).
        </Text>
      </Card>
      <CostCard />
    </>
  );
};

const UnpredictabilityCard = () => {
  const ctrl = controller;
  const h = ctrl.stats.wait;
  const lambda = ctrl.cfg.lambda;
  const rows = h.rows().map((r) => ({ x0: r.x0 / 60, x1: r.x1 / 60, d: h.total ? r.n / h.total / ((r.x1 - r.x0) / 60) : 0 }));
  const curve = Array.from({ length: 81 }, (_, i) => {
    const x = (i / 80) * (h.hi / 60);
    return { x, d: lambda * 60 * Math.exp(-lambda * 60 * x) };
  });
  const periodic = ctrl.cfg.method === 'periodic';
  return (
    <Card
      title="Непередбачуваність моменту перевірки"
      sub={periodic ? 'періодичний розклад: момент наступної перевірки відомий заздалегідь' : isShared(ctrl.net) ? 'інтервали між спільними перевірками' : 'інтервали між резидентними перевірками однієї ідентичності'}
      foot="Крива — щільність λ·e^(−λt) розкладу без післядії (основа, п. 5.2)."
    >
      <PlotFigure
        deps={[ctrl.version, ctrl.fingerprint]}
        make={() =>
          Plot.plot({
            width: W,
            height: 150,
            marginLeft: 44,
            style: plotStyle,
            x: { label: 'інтервал між перевірками t_wait, хв', domain: [0, h.hi / 60] },
            y: { label: 'щільність, хв⁻¹', grid: true, ticks: 3 },
            marks: [
              Plot.rectY(rows, { x1: 'x0', x2: 'x1', y: 'd', fill: C.resident, fillOpacity: 0.75, insetLeft: 1, insetRight: 1 }),
              Plot.line(curve, { x: 'x', y: 'd', stroke: '#efefef', strokeWidth: 1.5 }),
              Plot.ruleY([0], { stroke: '#474747' }),
              Plot.tip(rows, Plot.pointerX({ x: (d: { x0: number; x1: number }) => (d.x0 + d.x1) / 2, y: 'd', title: (d: { x0: number; x1: number; d: number }) => `${fmt(d.x0, 0)}–${fmt(d.x1, 0)} хв: ${fmtExp(d.d, 2)}` })),
            ],
          })
        }
      />
      <Text size="xs" c="dimmed">
        Інтервалів: {h.total}. На початку прогону довгі інтервали ще не встигли завершитися, тому стовпчики зсунуті ліворуч від кривої. Відсутність післядії приховує, <i>коли</i> буде перевірка, а не скільки їх у середньому: середню потребу супротивник планує точно, але не може зосередити потужність у відомий момент (основа, п. 5.2).
      </Text>
    </Card>
  );
};

const DeadlineCard = () => {
  const ctrl = controller;
  const { rtHonest, rtSybil } = ctrl.stats;
  const toRows = (h: typeof rtHonest, who: string) => h.rows().map((r) => ({ x0: r.x0, x1: r.x1, n: r.n, who }));
  const rows = [...toRows(rtHonest, 'чесні вузли'), ...toRows(rtSybil, 'Сивілли (вчасні)')];
  const s = ctrl.stats;
  const honestChecks = s.honestOk + s.honestMiss;
  const missShare = honestChecks ? s.honestMiss / honestChecks : 0;
  return (
    <Card
      title="Жорстко обмежений строк відповіді"
      sub="час від видачі перевірки до відповіді; межа — вікно відповіді Δ"
      foot="ε_max = (δ / (λ·L))^(1/j*) — припустима частка хибних відхилень чесних вузлів (основа, п. 5.6)."
    >
      <PlotFigure
        deps={[ctrl.version, ctrl.fingerprint]}
        make={() =>
          Plot.plot({
            width: W,
            height: 160,
            marginLeft: 44,
            style: plotStyle,
            x: { label: 'час відповіді, с', domain: [0, rtHonest.hi] },
            y: { label: 'відповідей', grid: true, ticks: 3 },
            color: { domain: ['чесні вузли', 'Сивілли (вчасні)'], range: [C.honest, C.sybil], legend: true },
            marks: [
              Plot.rectY(rows, { x1: 'x0', x2: 'x1', y: 'n', fill: 'who', fillOpacity: 0.8, insetLeft: 1, insetRight: 1 }),
              Plot.ruleX([ctrl.window], { stroke: C.miss, strokeWidth: 2, strokeDasharray: '4,3' }),
              Plot.text([ctrl.window], { x: (d: number) => d, frameAnchor: 'top', text: () => 'Δ', fill: C.miss, dx: -8, dy: 4 }),
              Plot.ruleY([0], { stroke: '#474747' }),
            ],
          })
        }
      />
      <div className="kv">
        <span>частка хибних відхилень чесних вузлів p_fp (виміряно в прогоні)</span>
        <span>{fmt(missShare, 4)}</span>
        <span>припустима частка ε_max (аналітично)</span>
        <span>{fmt(epsMax(ctrl.cfg.lambda), 4)}</span>
      </div>
      <Text size="xs" c="dimmed" mt={4}>
        Відповідь, що не надійшла протягом Δ за годинником верифікатора, — пропуск. Без жорсткого строку перевірки можна обслуговувати чергою у зручний час, і замість одночасної потужності супротивникові вистачає сумарної роботи.
      </Text>
    </Card>
  );
};

const CostCard = () => {
  const ctrl = controller;
  const c = ctrl.adversaryCost(1);
  const f = phi(ctrl.cfg.m, ctrl.window, ctrl.cfg.sigma);
  return (
    <Card
      title="Повторювані витрати на підтримання участі"
      sub="витрати супротивника від початку прогону, ціни калібрування"
      foot="φ(m, Δ, σ) = 2^m·e_op·p_E + P_min·Δ·p_C (основа, п. 6.2), γ = 1."
    >
      <div className="kv">
        <span>оренда каналів, канал·год (M · t)</span>
        <span>{fmt(c.rentedH, 2)}</span>
        <span>з них канали обчислювали відповіді</span>
        <span>{fmt(c.busyH, 2)}</span>
        <span>оренда, USD</span>
        <span>{fmt(c.rent, 4)}</span>
        <span>енергія на відповіді, надіслані вчасно, USD</span>
        <span>{fmtExp(c.energy, 2)}</span>
        <span>вартість однієї відповіді φ, USD</span>
        <span>{fmtExp(f, 2)}</span>
      </div>
      <Text size="xs" c="dimmed" mt={4}>
        Кожна ідентичність, яку утримує супротивник, платить щоразу, коли її перевіряють: разові витрати входу стають постійними витратами на участь. Скільки це коштує в масштабі і що насправді стримує атаку — на вкладці «Науковий результат 2 · Вартість».
      </Text>
    </Card>
  );
};
