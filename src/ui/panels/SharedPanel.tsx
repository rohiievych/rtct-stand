// Cards of the shared check (src/shared/network-shared.ts): the pulse, the influence quota, the verifier
// committee, and two official runs of the shared-check series.

import { Text, Timeline } from '@mantine/core';
import { CAL, epsMax } from '../../params.ts';
import { controller, isShared, T_MAT } from '../sim/controller.ts';
import { useOfficial } from '../sim/official.ts';
import { Card, Plot, PlotFigure, Prov, fmt, plotStyle } from '../common.tsx';
import { count, plural } from '../words.ts';
import { C } from '../theme.ts';

const W = 400;
const pct = (x: number): string => (Number.isFinite(x) ? `${fmt(100 * x, 1)} %` : '—');

/** P(Bin(c, p) > c/2): capture probability of a committee of c members drawn with replacement. */
export const captureProbability = (c: number, p: number): number => {
  if (c <= 0) return 0;
  if (p <= 0) return 0;
  if (p >= 1) return 1;
  let term = (1 - p) ** c;
  let s = 0;
  for (let a = 0; a <= c; a++) {
    if (a > (c - 1) / 2) s += term;
    term = a < c ? (term * (c - a) * p) / ((a + 1) * (1 - p)) : 0;
  }
  return s;
};

/** Mean accepted tokens per pulse (resolved pulses only). */
const pulseMeans = () => {
  const net = controller.net;
  if (!isShared(net)) return null;
  const done = net.pulses.filter((p) => p.resolved);
  const n = done.length;
  const mean = (f: (p: (typeof done)[number]) => number) => (n ? done.reduce((a, p) => a + f(p), 0) / n : Number.NaN);
  return { n, honest: mean((p) => p.honestPassed), sybil: mean((p) => p.sybilPassed), late: mean((p) => p.sybilLate), captured: mean((p) => p.captured / Math.max(1, p.honestChecked + p.sybilChecked)) };
};

export const SharedStepsCard = () => {
  const ctrl = controller;
  const net = ctrl.net;
  if (!isShared(net)) return null;
  const s = ctrl.stats;
  const cfg = net.cfg;
  const p = net.lastPulse;
  const c = cfg.committee;
  return (
    <Card title="Як проходить спільна перевірка" sub="кроки перевірки й лічильники від початку прогону">
      <Timeline active={6} bulletSize={14} lineWidth={2} color="gray">
        <Timeline.Item title={<Text size="xs" fw={600}>Маяк випадковості призначає момент перевірки</Text>}>
          <Text size="xs" c="dimmed">
            спільних перевірок: <b style={{ color: C.resident }}>{net.pulses.length}</b>, у середньому λ = {fmt(cfg.lambda * 3600, 3)} на год; момент наступної заздалегідь не знає ніхто, зокрема супротивник
          </Text>
        </Timeline.Item>
        <Timeline.Item title={<Text size="xs" fw={600}>Усі ідентичності мережі отримують ту саму перевірку одночасно</Text>}>
          <Text size="xs" c="dimmed">
            в останній перевірці: {p ? p.honestChecked + p.sybilChecked : 0} ідентичностей; завдання складності m = {cfg.m} біт, t₁(m) = {fmt(ctrl.t1, 2)} с на найменшій допустимій швидкості
          </Text>
        </Timeline.Item>
        <Timeline.Item title={<Text size="xs" fw={600}>Відповідь приймають лише у вікні Δ за годинником верифікатора</Text>}>
          <Text size="xs" c="dimmed">
            Δ = {fmt(net.windowSeconds, 2)} с; за вікно один канал супротивника обчислює в середньому η = Δ/t₁(m) = {fmt(net.eta, 2)} токена, тож {cfg.channels} {plural(cfg.channels, ['канал', 'канали', 'каналів'])} дають у середньому не більше ηM = {fmt(net.capacityPerPulse, 2)} токена на перевірку
          </Text>
        </Timeline.Item>
        <Timeline.Item title={<Text size="xs" fw={600}>{c > 0 ? `Вердикт ухвалює комітет із ${c} ${c % 10 === 1 && c % 100 !== 11 ? 'верифікатора' : 'верифікаторів'} більшістю` : 'Вердикт: вчасно або пропуск'}</Text>}>
          <Text size="xs" c="dimmed">
            вчасно: чесні {s.honestOk}, Сивілли {s.sybilOk} · пропуски: чесні {s.honestMiss}, Сивілли {s.sybilMiss}
            {c > 0 && (
              <>
                {' '}· захоплених комітетів {net.capturedTotal}, відхилено вчасних чесних токенів {net.honestRejectedTotal}
              </>
            )}
          </Text>
        </Timeline.Item>
        <Timeline.Item title={<Text size="xs" fw={600}>Санкція: після j* = {CAL.jStar} пропусків поспіль ідентичність вилучають</Text>}>
          <Text size="xs" c="dimmed">
            вилучено Сивілл {s.sybilEvictions} · хибно вилучено чесних {s.honestEvictions} · Сивілла повертається не раніше ніж через t_regen = {fmt(cfg.tRegen / 3600, 1)} год, з нульовою квотою
          </Text>
        </Timeline.Item>
        <Timeline.Item title={<Text size="xs" fw={600}>Квота впливу — пройдені перевірки за останні {fmt(T_MAT / 3600, 0)} год</Text>}>
          <Text size="xs" c="dimmed">
            квота Сивілл {net.quotaSybil}, чесних вузлів {net.quotaHonest}; частка Сивілл у квоті <b style={{ color: C.sybil }}>{pct(net.influence)}</b>. За квотою зважують голоси й вибирають комітети
          </Text>
        </Timeline.Item>
      </Timeline>
    </Card>
  );
};

export const PulseTokensCard = () => {
  const ctrl = controller;
  const net = ctrl.net;
  if (!isShared(net)) return null;
  const rows = net.pulses.filter((p) => p.resolved).map((p) => ({ i: p.index, sybil: p.sybilPassed, late: p.sybilLate }));
  const cap = net.capacityPerPulse;
  const m = pulseMeans()!;
  const yMax = Math.max(cap * 1.6, ...rows.map((r) => r.sybil), 1);
  return (
    <Card
      title="Токени Сивілл, прийняті на кожній спільній перевірці"
      sub={`межа — ηM: найбільше, що ${count(net.cfg.channels, ['канал', 'канали', 'каналів'])} обчислюють за одне вікно Δ`}
      foot="η = Δ·h_adv/2^m — коефіцієнт переваги супротивника; тут h_adv = h₁^min, тобто η = Δ/t₁(m). За σ = 0 робота завдання випадкова, тож окрема перевірка може дати більше за ηM, а середнє — ні."
    >
      <PlotFigure
        deps={[ctrl.version, ctrl.fingerprint]}
        make={() =>
          Plot.plot({
            width: W,
            height: 150,
            marginLeft: 40,
            style: plotStyle,
            x: { label: 'спільна перевірка, №', domain: [0.5, Math.max(10, rows.length) + 0.5] },
            y: { label: 'токенів Сивілл', grid: true, ticks: 4, domain: [0, yMax] },
            marks: [
              Plot.rectY(rows, { x1: (d: { i: number }) => d.i - 0.4, x2: (d: { i: number }) => d.i + 0.4, y: 'sybil', fill: C.sybil, fillOpacity: 0.8 }),
              Plot.rectY(rows.filter((r) => r.late > 0), { x1: (d: { i: number }) => d.i - 0.4, x2: (d: { i: number }) => d.i + 0.4, y: 'late', fill: '#9887ef', fillOpacity: 0.9 }),
              Plot.ruleY([cap], { stroke: '#9c9c9c', strokeDasharray: '5,3', strokeWidth: 1.5 }),
              Plot.text([cap], { y: (d: number) => d, frameAnchor: 'right', text: () => 'ηM', fill: '#c9c9c9', dy: -7, dx: -2 }),
              Plot.ruleY([0], { stroke: '#474747' }),
              Plot.tip(rows, Plot.pointerX({ x: 'i', y: 'sybil', title: (d: { i: number; sybil: number; late: number }) => `перевірка №${d.i}: ${d.sybil} токенів Сивілл${d.late ? `, з них ${d.late} із запізненням` : ''}` })),
            ],
          })
        }
      />
      <div className="kv">
        <span>у середньому за перевірку (виміряно в прогоні)</span>
        <span>{fmt(m.sybil, 2)}</span>
        <span>межа ηM (аналітично)</span>
        <span>{fmt(cap, 2)}</span>
        <span>чесних токенів за перевірку</span>
        <span>{fmt(m.honest, 1)}</span>
      </div>
      <Text size="xs" c="dimmed" mt={4}>
        Скільки б ідентичностей не зареєстрував супротивник, кожна спільна перевірка дає йому не більше токенів, ніж обчислюють його канали за вікно Δ. Решта ідентичностей пропускає перевірку й після {CAL.jStar} пропусків поспіль вилучається.
        {net.cfg.committee > 0 && ' Фіолетовим позначено токени, обчислені після вікна і прийняті захопленим комітетом.'}
      </Text>
    </Card>
  );
};

export const QuotaCard = () => {
  const ctrl = controller;
  const net = ctrl.net;
  if (!isShared(net)) return null;
  const horizonH = net.cfg.horizon / 3600;
  const series = ['частка Сивілл у мережі', 'частка квоти впливу Сивілл'];
  const rows = net.samples.flatMap((x) => [
    { t: x.time / 3600, v: x.presence, s: series[0] },
    { t: x.time / 3600, v: x.influence, s: series[1] },
  ]);
  const m = pulseMeans()!;
  const bound = m.n ? net.influenceBound(m.honest) : Number.NaN;
  return (
    <Card
      title="Присутність проти впливу"
      sub="частка ідентичностей Сивілли в мережі і їхня частка квоти впливу"
      foot={`Межа твердження 3.1: ηM / (ηM + (1 − ε)·k_h), де (1 − ε)·k_h — чесні токени за перевірку; ε_max = ${fmt(epsMax(net.cfg.lambda), 4)}. Мережа на початку прогону вже існує: чесні вузли мають квоту за попередні ${fmt(T_MAT / 3600, 0)} год, Сивілли входять з нульовою.`}
    >
      <PlotFigure
        deps={[ctrl.version, ctrl.fingerprint]}
        make={() =>
          Plot.plot({
            width: W,
            height: 170,
            marginLeft: 44,
            style: plotStyle,
            x: { label: 'модельний час, год', domain: [0, horizonH] },
            y: { label: 'частка', domain: [0, 1], grid: true, ticks: 4, tickFormat: (d: number) => `${d * 100} %` },
            color: { domain: series, range: [C.sybil, '#f0a0a0'], legend: true },
            marks: [
              Number.isFinite(bound) ? Plot.ruleY([bound], { stroke: '#9c9c9c', strokeDasharray: '5,3', strokeWidth: 1.5 }) : null,
              Plot.lineY(rows, { x: 't', y: 'v', z: 's', stroke: 's', strokeWidth: 2 }),
              Plot.ruleY([0], { stroke: '#474747' }),
              Plot.tip(rows, Plot.pointerX({ x: 't', y: 'v', z: 's', stroke: 's', title: (d: { t: number; v: number; s: string }) => `${d.s}\n${fmt(d.t, 2)} год: ${pct(d.v)}` })),
            ],
          })
        }
      />
      <div className="kv">
        <span>частка квоти впливу Сивілл зараз</span>
        <span>{pct(net.influence)}</span>
        <span>межа твердження 3.1 (сіра штрихова)</span>
        <span>{pct(bound)}</span>
      </div>
      <Text size="xs" c="dimmed" mt={4}>
        За правилом «одна ідентичність — один голос» вплив дорівнював би присутності, і дешеві ідентичності давали б його даром. Квота рахує лише пройдені спільні перевірки, тож вплив супротивника обмежений його одночасною потужністю ηM, а не кількістю зареєстрованих ідентичностей.
      </Text>
    </Card>
  );
};

export const CommitteeCard = () => {
  const ctrl = controller;
  const net = ctrl.net;
  if (!isShared(net) || net.cfg.committee <= 0) return null;
  const c = net.cfg.committee;
  const rows = net.pulses.filter((p) => p.resolved).map((p) => ({ i: p.index, rate: p.captured / Math.max(1, p.honestChecked + p.sybilChecked), pred: captureProbability(c, p.pAdv), pAdv: p.pAdv }));
  const series = ['частка захоплених комітетів (виміряно)', 'P(Bin(c, p) > c/2) за часткою квоти p'];
  const plotRows = rows.flatMap((r) => [
    { i: r.i, v: r.rate, s: series[0] },
    { i: r.i, v: r.pred, s: series[1] },
  ]);
  const sel = ctrl.selected;
  const com = sel !== null ? net.committeeOf(sel) : null;
  const comSybil = com ? com.members.filter((m) => net.nodes[m].sybil).length : 0;
  return (
    <Card
      title={`Комітет із ${c} ${c % 10 === 1 && c % 100 !== 11 ? 'верифікатора' : 'верифікаторів'}`}
      sub="для кожного токена маяк вибирає верифікаторів пропорційно до квоти впливу; вердикт — більшістю"
      foot="Комітет захоплений, якщо в ньому більшість Сивілл. Захоплений комітет відхиляє чесний токен і приймає токен Сивілли, обчислений після вікна, аж до наступної перевірки."
    >
      <PlotFigure
        deps={[ctrl.version, ctrl.fingerprint]}
        make={() =>
          Plot.plot({
            width: W,
            height: 160,
            marginLeft: 44,
            style: plotStyle,
            x: { label: 'спільна перевірка, №', domain: [0.5, Math.max(10, rows.length) + 0.5] },
            y: { label: 'частка', domain: [0, 1], grid: true, ticks: 4, tickFormat: (d: number) => `${d * 100} %` },
            color: { domain: series, range: [C.sybil, '#9c9c9c'], legend: true },
            marks: [
              Plot.line(plotRows.filter((r) => r.s === series[1]), { x: 'i', y: 'v', stroke: '#9c9c9c', strokeDasharray: '5,3', strokeWidth: 1.5 }),
              Plot.line(plotRows.filter((r) => r.s === series[0]), { x: 'i', y: 'v', stroke: C.sybil, strokeWidth: 2 }),
              Plot.ruleY([0], { stroke: '#474747' }),
            ],
          })
        }
      />
      <Text size="xs" c="dimmed" mt={4}>
        Захоплення живить саме себе: відхилені чесні токени не додаються до квоти, а запізнілі токени Сивілл додаються, тож частка супротивника у виборі комітетів зростає. Вилучення з обнуленням квоти цей цикл лише підсилює.
      </Text>
      <Text size="xs" mt={6} c={com ? (com.captured ? C.sybil : C.ink) : 'dimmed'}>
        {com
          ? `Комітет вибраного вузла на останній перевірці: ${count(com.members.length, ['верифікатор', 'верифікатори', 'верифікаторів'])}, із них Сивілл ${comSybil} — ${com.captured ? 'захоплений' : 'чесна більшість'}. На карті члени комітету з'єднані з вузлом пунктиром.`
          : 'Виберіть вузол на карті, щоб побачити комітет, який перевіряв його токен на останній перевірці.'}
      </Text>
    </Card>
  );
};

interface HonestMajority {
  rows: { rule: string; sigma: number; p: number; c?: number; tAtt?: string; committeeBy?: string; influenceMean: number; bound?: number; boundNominal?: number }[];
}

/** Official run: influence of the adversary with a committee drawn by quota, σ = 0. */
export const CommitteeOfficialCard = () => {
  const off = useOfficial<HonestMajority>('honest-majority');
  if (!off) return null;
  const base = off.data.rows.filter((r) => r.rule === 'quota-shared' && r.sigma === 0);
  const com = off.data.rows.filter((r) => r.rule === 'quota-shared-committee' && r.sigma === 0 && r.committeeBy === 'quota' && r.tAtt === 'Δ+d0q' && [7, 15, 31].includes(r.c ?? 0));
  const label = (c: number) => `комітет із ${c}`;
  const series = ['без комітету', label(7), label(15), label(31)];
  const rows = [...base.map((r) => ({ p: r.p, v: r.influenceMean, s: series[0] })), ...com.map((r) => ({ p: r.p, v: r.influenceMean, s: label(r.c!) }))].sort((a, b) => a.p - b.p);
  const bound = base.map((r) => ({ p: r.p, v: r.boundNominal ?? r.bound ?? Number.NaN }));
  return (
    <Card
      title="Комітет і поріг чесної більшості в офіційному прогоні"
      sub="частка впливу супротивника залежно від його частки одночасної потужності p, σ = 0, 1000 чесних вузлів, 30 діб"
      prov={<Prov kind="run" runId={off.runId} note={off.prediction} />}
      foot="Сіра штрихова — межа твердження 3.1. Колапс — вплив прямує до 1 через захоплення комітетів."
    >
      <PlotFigure
        deps={[off.runId]}
        make={() =>
          Plot.plot({
            width: W,
            height: 180,
            marginLeft: 44,
            style: plotStyle,
            x: { label: 'частка одночасної потужності супротивника p', domain: [0, 0.72] },
            y: { label: 'частка впливу', domain: [0, 1], grid: true, ticks: 4 },
            color: { domain: series, range: [C.ink, '#eb6263', '#f0a0a0', '#9887ef'], legend: true },
            marks: [
              Plot.line(bound, { x: 'p', y: 'v', stroke: '#9c9c9c', strokeDasharray: '5,3', strokeWidth: 1.5 }),
              Plot.line(rows, { x: 'p', y: 'v', z: 's', stroke: 's', strokeWidth: 2, marker: 'circle' }),
              Plot.ruleY([0], { stroke: '#474747' }),
              Plot.tip(rows, Plot.pointer({ x: 'p', y: 'v', title: (d: { p: number; v: number; s: string }) => `${d.s}, p = ${fmt(d.p, 2)}: ${fmt(d.v, 3)}` })),
            ],
          })
        }
      />
    </Card>
  );
};

interface SharedVsIndependent {
  rows: { schedule: string; sigma: number; migrate?: boolean | null; k: number; full: { channels?: number; devices?: number } }[];
}

/** Official run: minimal adversary channels to keep k identities, shared vs independent check. */
export const SharedVsIndependentCard = () => {
  const off = useOfficial<SharedVsIndependent>('shared-vs-independent');
  if (!off) return null;
  const ch = (r: SharedVsIndependent['rows'][number]) => (r.schedule === 'independent' ? r.full.channels : r.full.devices) ?? Number.NaN;
  const series = ['спільна перевірка', 'незалежні перевірки'];
  const rows = off.data.rows
    .filter((r) => r.sigma === 0 && (r.schedule === 'shared-random' || r.schedule === 'independent'))
    .map((r) => ({ k: r.k, v: ch(r), s: r.schedule === 'independent' ? series[1] : series[0] }))
    .filter((r) => Number.isFinite(r.v));
  const net = controller.net;
  const k = net.cfg.sybils;
  return (
    <Card
      title="Одночасна потужність для утримання k ідентичностей"
      sub="мінімальна кількість каналів супротивника, щоб утримати всі k ідентичностей, σ = 0"
      prov={<Prov kind="run" runId={off.runId} note={off.prediction} />}
      foot="Спільна перевірка вимагає приблизно k/η каналів, бо всі k токенів треба обчислити в одному вікні Δ; незалежні перевірки рознесені в часі, і їм вистачає середнього навантаження k·a_h."
    >
      <PlotFigure
        deps={[off.runId, k]}
        make={() =>
          Plot.plot({
            width: W,
            height: 190,
            marginLeft: 48,
            style: plotStyle,
            x: { type: 'log', label: 'кількість ідентичностей k' },
            y: { type: 'log', label: 'каналів M', grid: true },
            color: { domain: series, range: [C.resident, C.ink2], legend: true },
            marks: [
              Plot.line(rows, { x: 'k', y: 'v', z: 's', stroke: 's', strokeWidth: 2, marker: 'circle' }),
              Plot.tip(rows, Plot.pointer({ x: 'k', y: 'v', title: (d: { k: number; v: number; s: string }) => `${d.s}: k = ${d.k}, ${count(d.v, ['канал', 'канали', 'каналів'])}` })),
            ],
          })
        }
      />
    </Card>
  );
};


/** Result 2 under the shared check: the adversary's pool against one pulse. */
export const SharedPoolCard = () => {
  const ctrl = controller;
  const net = ctrl.net;
  if (!isShared(net)) return null;
  const M = net.cfg.channels;
  const util = net.now > 0 && M > 0 ? net.busyChannelSeconds / (M * net.now) : 0;
  const alive = net.nodes.reduce((a, n) => a + (n.alive && n.sybil ? 1 : 0), 0);
  const need = net.cfg.sybils / net.eta;
  return (
    <Card
      title="Пул каналів супротивника проти спільної перевірки"
      sub="одночасна потужність, якої вимагає спільна перевірка"
      foot="η = Δ·h_adv/2^m; щоб утримати k ідентичностей, кожна перевірка має дати k токенів за одне вікно Δ, тобто потрібно не менше k/η каналів."
    >
      <div className="kv">
        <span>каналів M</span>
        <span>{M}</span>
        <span>токенів за одну перевірку, не більше ηM</span>
        <span>{fmt(net.capacityPerPulse, 2)}</span>
        <span>пул ресурсів входу A</span>
        <span>{net.cfg.sybils}</span>
        <span>каналів, щоб утримати всі A ідентичностей, A/η</span>
        <span>{fmt(need, 1)}</span>
        <span>ідентичностей Сивілли в мережі зараз</span>
        <span>{alive}</span>
        <span>частка часу, коли канали обчислюють</span>
        <span>{pct(util)}</span>
      </div>
      <Text size="xs" c="dimmed" mt={6}>
        Між перевірками канали супротивника простоюють: робота потрібна лише у вікні Δ, але вся одразу. Тому за спільної перевірки стримує не сумарна робота, а одночасна потужність, і її потрібно в η разів менше, ніж ідентичностей.
      </Text>
    </Card>
  );
};
