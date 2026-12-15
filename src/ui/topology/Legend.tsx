// Legend of the topology map ("Умовні позначення"), opened from a button so it takes no room otherwise.
// Every symbol here is drawn the way the canvas renderer draws it (same colours, same shapes).

import type { ReactNode } from 'react';
import { CAL } from '../../params.ts';
import { C, FONT, MONO } from '../theme.ts';

const ink2 = C.ink2;
const ghost = 'rgba(235,98,99,0.45)';
const SAMPLE = { honest: 22, sybil: 43, ghosts: 5 };

/** Annotated example of one group disc: what every part of it means. */
const GroupAnatomy = () => {
  const { honest, sybil, ghosts } = SAMPLE;
  const total = honest + sybil + ghosts;
  const alive = honest + sybil;
  const cx = 78;
  const cy = 78;
  const r = 52;
  const lw = 5;
  const arc = (from: number, to: number) => {
    const a0 = -Math.PI / 2 + (from / total) * 2 * Math.PI;
    const a1 = -Math.PI / 2 + (to / total) * 2 * Math.PI;
    const rr = r - lw / 2;
    const large = a1 - a0 > Math.PI ? 1 : 0;
    return `M ${cx + rr * Math.cos(a0)} ${cy + rr * Math.sin(a0)} A ${rr} ${rr} 0 ${large} 1 ${cx + rr * Math.cos(a1)} ${cy + rr * Math.sin(a1)}`;
  };
  const tag = (n: number, x: number, y: number) => (
    <g>
      <circle cx={x} cy={y} r={7.5} fill="#2a2f37" stroke="#4a515c" />
      <text x={x} y={y + 0.5} fill={C.ink} fontSize={10} fontWeight={600} textAnchor="middle" dominantBaseline="middle" fontFamily={FONT}>
        {n}
      </text>
    </g>
  );
  return (
    <svg width={160} height={158} style={{ flex: 'none' }}>
      <circle cx={cx} cy={cy} r={r + 3 + 6} fill="rgba(210,142,5,0.34)" />
      <circle cx={cx} cy={cy} r={r} fill={C.surface2} />
      <path d={arc(0, honest)} stroke={C.honest} strokeWidth={lw} fill="none" />
      <path d={arc(honest, honest + sybil)} stroke={C.sybil} strokeWidth={lw} fill="none" />
      <path d={arc(honest + sybil, total)} stroke={ghost} strokeWidth={lw} fill="none" strokeDasharray="3 3" />
      <text x={cx - 7} y={cy - 6.5} textAnchor="middle" dominantBaseline="middle" fontFamily={FONT}>
        <tspan fill={C.ink} fontSize={19} fontWeight={600}>
          {alive}
        </tspan>
        <tspan fill={ink2} fontSize={11} dx={4}>
          вузлів
        </tspan>
      </text>
      <text x={cx} y={cy + 13} fill="#f0a0a0" fontSize={11} textAnchor="middle" dominantBaseline="middle" fontFamily={FONT}>
        Сивілли: {Math.round((100 * sybil) / alive)} %
      </text>
      {tag(1, cx + 41, cy - 20)}
      {tag(2, cx, cy + 31)}
      {tag(3, cx - r - 1, cy + 30)}
      {tag(4, cx + r + 9, cy + 44)}
    </svg>
  );
};

const Num = ({ n }: { n: number }) => (
  <span style={{ display: 'inline-block', width: 15, height: 15, lineHeight: '15px', borderRadius: 8, background: '#2a2f37', border: '1px solid #4a515c', color: C.ink, fontSize: 10, fontWeight: 600, textAlign: 'center', marginRight: 6, flex: 'none' }}>{n}</span>
);

const Row = ({ icon, children }: { icon: ReactNode; children: ReactNode }) => (
  <div style={{ display: 'flex', gap: 8, alignItems: 'flex-start' }}>
    <div style={{ width: 34, flex: 'none', display: 'flex', justifyContent: 'center', paddingTop: 1 }}>{icon}</div>
    <div>{children}</div>
  </div>
);

const Section = ({ title, children }: { title: string; children: ReactNode }) => (
  <div>
    <div style={{ fontSize: 11, fontWeight: 600, color: C.ink, textTransform: 'uppercase', letterSpacing: 0.4, margin: '2px 0 6px' }}>{title}</div>
    <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '6px 14px' }}>{children}</div>
  </div>
);

const Svg = ({ w = 30, h = 20, children }: { w?: number; h?: number; children: ReactNode }) => (
  <svg width={w} height={h} style={{ display: 'block' }}>
    {children}
  </svg>
);

const dot = (fill: string, r = 4.5, cx = 15, cy = 10) => <circle cx={cx} cy={cy} r={r} fill={fill} />;
/** Arc that starts at 12 o'clock and runs clockwise over `share` of the circle, as the renderer draws countdowns. */
const ring = (color: string, share: number, rr = 8, cx = 15, cy = 10, width = 2.2) => {
  const a1 = -Math.PI / 2 + share * 2 * Math.PI;
  return <path d={`M ${cx} ${cy - rr} A ${rr} ${rr} 0 ${share > 0.5 ? 1 : 0} 1 ${cx + rr * Math.cos(a1)} ${cy + rr * Math.sin(a1)}`} stroke={color} strokeWidth={width} fill="none" />;
};

export const LegendBody = () => (
  <div style={{ padding: '12px 14px', fontSize: 12, lineHeight: 1.4, color: '#c9c9c9', display: 'grid', gap: 14, fontFamily: FONT }}>
    <div>
      <div style={{ fontSize: 11, fontWeight: 600, color: C.ink, textTransform: 'uppercase', letterSpacing: 0.4, marginBottom: 6 }}>Група вузлів</div>
      <div style={{ display: 'flex', gap: 12 }}>
        <GroupAnatomy />
        <div style={{ display: 'grid', gap: 5, alignContent: 'start' }}>
          <div>
            Коло — група вузлів, чиї ідентифікатори починаються з однакових шістнадцяткових цифр, тобто мають спільний префікс (наприклад, <span style={{ fontFamily: MONO }}>b8</span>: від <span style={{ fontFamily: MONO }}>b8000000</span> до <span style={{ fontFamily: MONO }}>b8ffffff</span>). Кожне розкриття додає одну цифру, і група ділиться на підгрупи (до 16). Префікс групи видно в підказці під курсором і в рядку шляху над картою.
          </div>
          <div style={{ display: 'flex' }}>
            <Num n={1} />
            <span>Скільки вузлів групи зараз у мережі: чесних і Сивілл разом. На малому колі — лише число.</span>
          </div>
          <div style={{ display: 'flex' }}>
            <Num n={2} />
            <span>Яку частку з них становлять ідентичності Сивілли.</span>
          </div>
          <div style={{ display: 'flex' }}>
            <Num n={3} />
            <span>
              Обідок — склад групи: <span style={{ color: C.honest }}>сірий</span> — чесні вузли, <span style={{ color: C.sybil }}>червоний</span> — Сивілли, червоний пунктир — вилучені, що чекають повторного входу.
            </span>
          </div>
          <div style={{ display: 'flex' }}>
            <Num n={4} />
            <span>Помаранчевий ореол — у групі тривають перевірки; що ширший, то їх більше.</span>
          </div>
        </div>
      </div>
      <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '6px 14px', marginTop: 8 }}>
        <Row
          icon={
            <Svg>
              <circle cx={15} cy={10} r={6} fill={C.surface2} stroke={C.honest} strokeWidth={2} />
              <circle cx={15} cy={10} r={9} fill="none" stroke={C.victim} strokeWidth={2} />
            </Svg>
          }
        >
          синє кільце — у групі є жертва
        </Row>
        <Row
          icon={
            <Svg>
              <circle cx={15} cy={10} r={9} fill="rgba(255,255,255,0.03)" stroke="rgba(156,156,156,0.4)" />
              <circle cx={11} cy={9} r={2.5} fill={C.surface2} stroke={C.honest} strokeWidth={1.2} />
              <circle cx={18} cy={12} r={2.5} fill={C.surface2} stroke={C.sybil} strokeWidth={1.2} />
            </Svg>
          }
        >
          світле коло з підписом угорі — розкрита група (підпис — кількість вузлів і частка Сивілл); всередині її підгрупи
        </Row>
      </div>
    </div>

    <Section title="Окремі вузли">
      <Row icon={<Svg><circle cx={15} cy={10} r={9} fill="rgba(51,140,237,0.18)" />{dot(C.victim)}</Svg>}>жертва затемнення</Row>
      <Row icon={<Svg>{dot(C.honest)}</Svg>}>чесний вузол</Row>
      <Row icon={<Svg>{dot(C.sybil)}</Svg>}>ідентичність Сивілли</Row>
      <Row icon={<Svg>{dot(C.honest)}<circle cx={15} cy={10} r={7} fill="none" stroke="rgba(239,239,239,0.85)" strokeWidth={1.3} /></Svg>}>запис таблиці маршрутизації жертви</Row>
      <Row icon={<Svg>{dot(C.sybil)}<circle cx={15} cy={10} r={7} fill="none" stroke="#ffffff" strokeWidth={2} /></Svg>}>вибраний вузол</Row>
      <Row
        icon={
          <Svg>
            <circle cx={15} cy={10} r={4.5} fill="none" stroke="rgba(235,98,99,0.75)" strokeWidth={1.2} strokeDasharray="2 2" />
            {ring('rgba(235,98,99,0.35)', 0.6, 8, 15, 10, 2)}
          </Svg>
        }
      >
        вилучена ідентичність; дуга — скільки лишилося до повторного входу (t_regen)
      </Row>
    </Section>

    <Section title="Перевірки й вердикти">
      <Row icon={<Svg>{dot(C.honest)}{ring(C.resident, 0.7)}</Svg>}>резидентна перевірка: кожній ідентичності за розкладом (у RTCT — у випадкові моменти); дуга — скільки лишилося з вікна відповіді Δ</Row>
      <Row icon={<Svg>{dot(C.honest)}{ring(C.event, 0.45)}</Svg>}>подієва перевірка: ідентичність використали, а її вердикт «вчасно» старший за t_valid</Row>
      <Row icon={<Svg><path d="M 2 10 H 28" stroke={C.event} strokeWidth={1.4} strokeDasharray="3 3" /></Svg>}>подієва перевірка, яку запустив пошуковий запит жертви</Row>
      <Row icon={<Svg><circle cx={15} cy={10} r={8} fill="none" stroke={C.ok} strokeWidth={2} />{dot(C.honest, 3.5)}</Svg>}>
        <span style={{ color: '#53c556' }}>✓ вчасно</span>: відповідь надійшла протягом Δ; поруч — час відповіді
      </Row>
      <Row icon={<Svg><circle cx={15} cy={10} r={8} fill="none" stroke={C.miss} strokeWidth={2} />{dot(C.honest, 3.5)}</Svg>}>
        <span style={{ color: C.miss }}>✗ пропуск</span>: відповіді немає протягом Δ
      </Row>
      <Row
        icon={
          <Svg>
            {[0, 1, 2].map((j) => (
              <circle key={j} cx={10 + j * 5} cy={10} r={1.8} fill={j < 2 ? C.miss : 'none'} stroke={j < 2 ? 'none' : 'rgba(241,138,89,0.6)'} strokeWidth={0.8} />
            ))}
          </Svg>
        }
      >
        крапки під вузлом — пропуски поспіль; після j* = {CAL.jStar} ідентичність вилучають
      </Row>
      <Row icon={<Svg><circle cx={15} cy={10} r={8.5} fill="none" stroke={C.evict} strokeWidth={2.5} />{dot(C.sybil, 3.5)}</Svg>}>вилучення («хибне вилучення» — якщо вилучено чесний вузол)</Row>
      <Row icon={<Svg><circle cx={15} cy={10} r={8} fill="none" stroke="rgba(239,239,239,0.8)" strokeWidth={1.5} />{dot(C.sybil, 3.5)}</Svg>}>повторний вхід вилученої ідентичності</Row>
    </Section>

    <Section title="Спільна перевірка (метод «RTCT зі спільною перевіркою»)">
      <Row icon={<Svg><circle cx={15} cy={10} r={9.5} fill="rgba(210,142,5,0.4)" /><circle cx={15} cy={10} r={6.5} fill={C.surface2} /></Svg>}>маяк перевіряє всі ідентичності мережі в один момент, тож помаранчевий ореол з'являється на всіх групах водночас; над картою — номер перевірки і скільки лишилося з вікна Δ</Row>
      <Row icon={<Svg><path d="M 2 10 H 28" stroke="rgba(235,98,99,0.55)" strokeWidth={2} strokeDasharray="5 4" /></Svg>}>запис таблиці жертви без токена останньої завершеної перевірки: пошуковий запит його пропускає</Row>
      <Row icon={<Svg><path d="M 2 6 H 28" stroke="rgba(239,239,239,0.7)" strokeWidth={1.3} strokeDasharray="1.5 3" /><path d="M 2 14 H 28" stroke="rgba(235,98,99,0.8)" strokeWidth={1.3} strokeDasharray="1.5 3" /></Svg>}>комітет верифікаторів, що перевіряв токен вибраного вузла на останній перевірці: чесні верифікатори й Сивілли</Row>
    </Section>
    <Section title="Ребра й маршрути">
      <Row
        icon={
          <Svg h={22}>
            <path d="M 3 6 H 27" stroke="rgba(140,150,163,0.8)" strokeWidth={1.5} strokeLinecap="round" />
            <path d="M 4 15 H 26" stroke="rgba(235,98,99,0.85)" strokeWidth={5} strokeLinecap="round" />
          </Svg>
        }
      >
        ребро між групами: товщина — скільки зв'язків між їхніми вузлами; колір від сірого до червоного — частка зв'язків, що ведуть до Сивілл
      </Row>
      <Row
        icon={
          <Svg h={22}>
            <circle cx={9} cy={11} r={8} fill="rgba(255,255,255,0.03)" stroke="rgba(156,156,156,0.4)" />
            <path d="M 7 6 Q 13 7 17 11 M 6 15 Q 12 15 17 11" stroke="rgba(235,98,99,0.75)" strokeWidth={1.5} fill="none" />
            <path d="M 17 11 H 29" stroke="rgba(235,98,99,0.85)" strokeWidth={3} strokeLinecap="round" />
          </Svg>
        }
      >
        у розкритій групі ребро розгалужується до підгруп; гілки сходяться в точці на межі групи. Гілки блідих ребер видно під час наведення
      </Row>
      <Row
        icon={
          <Svg h={22}>
            <path d="M 3 6 Q 15 1 27 6" stroke={C.routeHonest} strokeWidth={2} fill="none" />
            <path d="M 3 16 Q 15 11 27 16" stroke={C.routeSybil} strokeWidth={2} fill="none" />
          </Svg>
        }
      >
        таблиця маршрутизації жертви: <span style={{ color: C.routeHonest }}>до чесного вузла</span> / <span style={{ color: C.routeSybil }}>до Сивілли</span>
      </Row>
      <Row
        icon={
          <Svg>
            <circle cx={6} cy={10} r={3} fill={C.routeHonest} />
            <circle cx={15} cy={10} r={3} fill={C.sybil} />
            <circle cx={24} cy={10} r={3} fill={C.event} />
          </Svg>
        }
      >
        пошуковий запит жертви: <span style={{ color: C.routeHonest }}>до чесного вузла</span>, <span style={{ color: C.sybil }}>перехоплено Сивіллою</span>, <span style={{ color: C.event }}>чекає подієвої перевірки</span>
      </Row>
      <Row
        icon={
          <Svg>
            <path d="M 2 10 H 20" stroke="#f5d76e" strokeWidth={3} />
            <path d="M 19 5 L 27 10 L 19 15 Z" fill="#f5d76e" />
          </Svg>
        }
      >
        маршрут пошуку від вибраного вузла до жертви; цифра біля вузла — номер кроку, червоний крок — до Сивілли
      </Row>
      <Row icon={<Svg><path d="M 2 10 H 28" stroke="rgba(239,239,239,0.55)" strokeWidth={1.2} strokeDasharray="4 4" /></Svg>}>контакти вибраного вузла</Row>
    </Section>
    <div style={{ fontSize: 11, color: ink2 }}>
      Розміщення груп і зв'язки між ними — ілюстративне подання: зв'язки обчислено з ідентифікаторів за правилом k-кошиків (до двох контактів на кошик), розміщення детерміноване; сама модель мережі використовує лише таблицю маршрутизації жертви. Стани вузлів, перевірки, вердикти й вилучення — з моделі мережі в браузері; це не офіційний прогін, і в дисертацію ці числа не цитуються.
    </div>
  </div>
);
