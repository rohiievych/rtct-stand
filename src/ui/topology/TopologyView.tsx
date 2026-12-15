import { useEffect, useLayoutEffect, useRef, useState, type ReactNode } from 'react';
import { ActionIcon, Button, CloseButton, Group, Paper, Popover, ScrollArea, Text, Tooltip } from '@mantine/core';
import { controller, isShared } from '../sim/controller.ts';
import { C } from '../theme.ts';
import { fmt } from '../common.tsx';
import { TopologyRenderer, type Focus, type Hover } from './renderer.ts';
import { binChunks, commonPrefix, hex32 } from './ids.ts';
import { CAL } from '../../params.ts';
import { LegendBody } from './Legend.tsx';
import { count, W } from '../words.ts';
import { IconChevronDown, IconChevronUp, IconInfoCircle, IconMinus, IconPlus, IconTarget, IconWaveSine, IconWorld } from '@tabler/icons-react';

/** Range of identifiers that a hexadecimal prefix covers, e.g. "b8" -> b8000000…b8ffffff. */
const idRange = (hex: string): string => `від ${hex.padEnd(8, '0')} до ${hex.padEnd(8, 'f')}`;

export const TopologyView = () => {
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const rendererRef = useRef<TopologyRenderer | null>(null);
  const [hover, setHover] = useState<Hover>(null);
  const [focus, setFocus] = useState<Focus>({ path: [0], scale: 1 });
  const [legend, setLegend] = useState(false);

  useEffect(() => {
    const canvas = canvasRef.current!;
    const r = new TopologyRenderer(canvas, controller);
    rendererRef.current = r;
    r.onHover = setHover;
    r.onFocus = setFocus;
    let raf = 0;
    let last = performance.now();
    const frame = (ts: number) => {
      const dt = Math.min(0.1, (ts - last) / 1000);
      last = ts;
      controller.tick(dt);
      r.draw();
      raf = requestAnimationFrame(frame);
    };
    raf = requestAnimationFrame(frame);
    const onZoomReq = (e: Event) => {
      const d = (e as CustomEvent).detail as { what: 'all' | 'victim' | 'node'; node?: number };
      if (d.what === 'all') r.zoomAll();
      else if (d.what === 'victim') r.zoomVictim();
      else if (d.node !== undefined) r.zoomNode(d.node);
    };
    window.addEventListener('rtct-zoom', onZoomReq);
    return () => {
      cancelAnimationFrame(raf);
      window.removeEventListener('rtct-zoom', onZoomReq);
    };
  }, []);

  const H = controller.hierarchy;
  const last = focus.path[focus.path.length - 1];
  const crumbTip = (g: number) => `група ${H.hex(g)}: ідентифікатори ${idRange(H.hex(g))}; префікс ${H.prefixBits(g)} біт = ${binChunks(H.groups[g].initMember >= 0 ? H.groups[g].initId : H.groups[g].prefix, H.prefixBits(g))}`;

  return (
    <div className="map">
      <canvas ref={canvasRef} />
      <div className="map-overlay" style={{ left: 12, top: 10, right: 12 }}>
        <Group justify="space-between" align="center" wrap="nowrap">
          <Paper px={10} radius="sm" bg="rgba(15,17,20,0.85)" withBorder style={{ borderColor: '#23262b', minWidth: 0, height: 30, boxSizing: 'border-box', display: 'flex', alignItems: 'center' }}>
            <Text size="13px" fw={600} c="#efefef" truncate="end">
              Логічна топологія мережі з розподіленою хеш-таблицею
            </Text>
          </Paper>
          <Group gap={6} wrap="nowrap">
            <Popover opened={legend} onChange={setLegend} position="bottom-end" width={600} shadow="md" closeOnClickOutside={false} closeOnEscape>
              <Popover.Target>
                <Button size="xs" variant={legend ? 'light' : 'default'} onClick={() => setLegend((o) => !o)} leftSection={<IconInfoCircle size={15} />} rightSection={legend ? <IconChevronUp size={14} /> : <IconChevronDown size={14} />}>
                  Умовні позначення
                </Button>
              </Popover.Target>
              <Popover.Dropdown p={0} bg="rgba(15,17,20,0.97)" style={{ borderColor: '#2a2d33' }}>
                <CloseButton size="sm" pos="absolute" top={8} right={8} style={{ zIndex: 1 }} aria-label="Закрити умовні позначення" onClick={() => setLegend(false)} />
                <ScrollArea.Autosize mah="calc(100vh - 330px)" type="auto" scrollbars="y">
                  <LegendBody />
                </ScrollArea.Autosize>
              </Popover.Dropdown>
            </Popover>
            <Tooltip label="Наблизити найменшу групу, що містить жертву і всю її таблицю маршрутизації" withArrow>
              <Button size="xs" variant="default" leftSection={<IconTarget size={15} color={C.victim} />} onClick={() => rendererRef.current?.zoomVictim()}>
                До жертви
              </Button>
            </Tooltip>
          </Group>
        </Group>
      </div>
      <PulseBanner />
      {last > 0 && (
        <div className="map-overlay" style={{ left: 12, bottom: 10 }}>
          <Paper px={10} radius="sm" bg="rgba(15,17,20,0.85)" withBorder style={{ borderColor: '#23262b', height: 32, boxSizing: 'border-box', display: 'flex', alignItems: 'center' }}>
            <Text size="xs" c="dimmed" span mr={6}>
              група
            </Text>
            <Text size="sm" className="mono" c="#efefef" span>
              {focus.path.slice(1).map((g, i) => (
                <span key={g}>
                  {i > 0 && <span style={{ color: '#6b6f76' }}>{' › '}</span>}
                  <Tooltip label={crumbTip(g)} withArrow>
                    <span style={{ cursor: g !== last ? 'pointer' : 'default', textDecoration: g !== last ? 'underline dotted #6b6f76' : undefined }} onClick={() => g !== last && rendererRef.current?.zoomGroup(g)}>
                      {H.hex(g)}
                    </span>
                  </Tooltip>
                </span>
              ))}
            </Text>
          </Paper>
        </div>
      )}
      <div className="map-overlay" style={{ right: 12, bottom: 10 }}>
        <Paper radius="sm" bg="rgba(15,17,20,0.85)" withBorder style={{ borderColor: '#23262b', display: 'flex', alignItems: 'center' }}>
          <ActionIcon variant="subtle" color="gray" size="md" aria-label="Віддалити" onClick={() => rendererRef.current?.zoomBy(0.5)}>
            <IconMinus size={15} />
          </ActionIcon>
          <Tooltip label="Масштаб відносно всієї мережі" withArrow>
            <Text size="xs" c="#c9c9c9" className="tabular" w={46} ta="center">
              ×{fmt(focus.scale, focus.scale < 10 ? 1 : 0)}
            </Text>
          </Tooltip>
          <ActionIcon variant="subtle" color="gray" size="md" aria-label="Наблизити" onClick={() => rendererRef.current?.zoomBy(2)}>
            <IconPlus size={15} />
          </ActionIcon>
          <div style={{ width: 1, alignSelf: 'stretch', background: '#2a2d33', margin: '4px 2px' }} />
          <Button size="xs" variant="subtle" color="gray" leftSection={<IconWorld size={15} />} onClick={() => rendererRef.current?.zoomAll()}>
            Уся мережа
          </Button>
        </Paper>
      </div>
      {hover && <HoverCard h={hover} />}
    </div>
  );
};

/** Shared check: the moment of the latest pulse and its outcome, over the top of the map. */
const PulseBanner = () => {
  const net = controller.net;
  if (!isShared(net)) return null;
  const p = net.lastPulse;
  if (!p) return null;
  const since = net.now - p.time;
  const open = since < net.windowSeconds;
  const fresh = since < 15 * 60;
  const checked = p.honestChecked + p.sybilChecked;
  return (
    <div className="map-overlay" style={{ left: '50%', top: 48, transform: 'translateX(-50%)', pointerEvents: 'none' }}>
      <Paper px={12} py={6} radius="sm" bg="rgba(15,17,20,0.88)" withBorder style={{ borderColor: open ? C.resident : '#23262b', opacity: open || fresh ? 1 : 0.75, maxWidth: 640 }}>
        <Group gap={8} wrap="nowrap" align="center">
          <IconWaveSine size={18} color={C.resident} style={{ flex: 'none' }} />
          <Text size="xs" c="#efefef" style={{ lineHeight: 1.35 }}>
            <b>Спільна перевірка №{p.index}</b>
            {open ? (
              <>
                {' · '}одна перевірка для всіх ідентичностей мережі одночасно ({checked}){' · '}
                <span style={{ color: C.resident }}>вікно Δ: лишилося {fmt(Math.max(0, net.windowSeconds - since), 1)} с</span>
              </>
            ) : (
              <>
                {' · '}пройшли {p.honestPassed} з {p.honestChecked} чесних і <span style={{ color: C.sybil }}>{p.sybilPassed} з {p.sybilChecked} Сивілл</span>
                {p.sybilLate > 0 && <> (із них {p.sybilLate} із запізненням через захоплений комітет)</>}
                {net.cfg.committee > 0 && <> · захоплених комітетів: {p.captured}</>}
              </>
            )}
          </Text>
        </Group>
      </Paper>
    </div>
  );
};

const HoverCard = ({ h }: { h: NonNullable<Hover> }) => {
  const net = controller.net;
  if (h.kind === 'group') {
    const g = h.info;
    const pct = (a: number, b: number) => (b ? `${Math.round((100 * a) / b)} %` : '—');
    return (
      <Tip x={h.x} y={h.y}>
        <b>Група {g.hex}</b> <span style={{ color: '#9c9c9c' }}>(префікс {g.bits} біт)</span>
        <br />
        <span style={{ color: '#9c9c9c' }}>ідентифікатори <span className="mono">{idRange(g.hex)}</span></span>
        <br />
        вузлів у мережі: {g.alive}, з них ідентичностей Сивілли: {g.sybil} ({pct(g.sybil, g.alive)})
        {g.ghosts ? (
          <>
            <br />
            вилучених, що чекають повторного входу: {g.ghosts}
          </>
        ) : null}
        {g.victim && (
          <>
            <br />
            <span style={{ color: C.victim }}>тут є жертва</span>
          </>
        )}
        <br />
        зв'язків з іншими групами: {g.linksOut}, з них до Сивілл {pct(g.linksOutSybil, g.linksOut)} · усередині групи: {g.linksIn}
        <br />
        перевірок триває: {g.active}
        <br />
        <span style={{ color: '#9c9c9c' }}>підгруп: {g.subgroups}</span>
      </Tip>
    );
  }
  if (h.kind === 'edge') {
    return (
      <Tip x={h.x} y={h.y}>
        <b>{h.a.startsWith('група') || h.b.startsWith('група') ? 'Ребро між групами' : 'Зв\'язок між вузлами'}</b>
        <br />
        {h.a} ↔ {h.b}
        <br />
        зв'язків: {h.n}, з них до Сивілл: {h.sybil} ({Math.round((100 * h.sybil) / h.n)} %)
      </Tip>
    );
  }
  const n = net.nodes[h.node];
  const v = net.nodes[net.victim].id;
  const fresh = Number.isFinite(n.lastOk) ? net.now - n.lastOk : Infinity;
  const shared = isShared(net) ? net : null;
  const com = shared ? shared.committeeOf(h.node) : null;
  const comSybil = com ? com.members.filter((m) => net.nodes[m].sybil).length : 0;
  const streak = controller.obs.streak(h.node);
  const open = controller.obs.open.get(h.node) ?? [];
  return (
    <Tip x={h.x} y={h.y}>
      <b style={{ color: h.node === net.victim ? C.victim : n.sybil ? C.sybil : C.ink }}>
        {h.node === net.victim ? 'Жертва затемнення' : n.sybil ? `Ідентичність Сивілли (ресурс входу №${n.resource + 1})` : 'Чесний вузол'}
      </b>
      <br />
      ідентифікатор <span className="mono">{hex32(n.id)}</span>
      {h.node !== net.victim && (
        <>
          <br />
          спільний префікс із жертвою: {commonPrefix(n.id, v)} біт
        </>
      )}
      <br />
      стан: {n.alive ? 'у мережі' : 'вилучено, чекає повторного входу (t_regen)'}
      <br />
      {shared ? (
        <>
          квота впливу: {count(shared.quotaOf(h.node), W.check)} за 24 год
          <br />
          токен останньої завершеної спільної перевірки: {shared.usable(h.node) ? 'є' : 'немає'}
          {com && (
            <>
              <br />
              <span style={{ color: com.captured ? C.sybil : C.ink }}>
                комітет останньої перевірки: {com.members.length} верифікаторів, із них Сивілл {comSybil} — {com.captured ? 'захоплений' : 'чесна більшість'}
              </span>
            </>
          )}
        </>
      ) : (
        <>
          вік вердикту «вчасно»: {Number.isFinite(fresh) ? `${fmt(fresh, 0)} с` : 'вердикту ще немає'} (t_valid = {fmt(controller.tValid, 1)} с)
        </>
      )}
      <br />
      пропусків поспіль: {streak} з j* = {CAL.jStar}
      {open.length > 0 && (
        <>
          <br />
          <span style={{ color: open[0].isEvent ? C.event : C.resident }}>
            триває {shared ? 'спільна' : open[0].isEvent ? 'подієва' : 'резидентна'} перевірка: лишилося {fmt(Math.max(0, controller.window - (net.now - open[0].t0)), 1)} с із Δ
          </span>
        </>
      )}
    </Tip>
  );
};

/** Hover card that stays inside the map: flips to the other side of the pointer near the right or bottom edge. */
const Tip = ({ x, y, children }: { x: number; y: number; children: ReactNode }) => {
  const ref = useRef<HTMLDivElement>(null);
  const [pos, setPos] = useState({ left: x + 14, top: y + 14 });
  useLayoutEffect(() => {
    const el = ref.current;
    const box = el?.offsetParent as HTMLElement | null;
    if (!el || !box) return;
    let left = x + 14;
    let top = y + 14;
    if (left + el.offsetWidth > box.clientWidth - 6) left = Math.max(6, x - 14 - el.offsetWidth);
    if (top + el.offsetHeight > box.clientHeight - 6) top = Math.max(6, y - 14 - el.offsetHeight);
    if (left !== pos.left || top !== pos.top) setPos({ left, top });
  });
  return (
    <div ref={ref} className="tooltip" style={pos}>
      {children}
    </div>
  );
};
