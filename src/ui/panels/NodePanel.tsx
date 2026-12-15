import { Button, Group, Table, Text } from '@mantine/core';
import { IconTarget, IconX, IconZoomIn } from '@tabler/icons-react';
import { CAL } from '../../params.ts';
import { controller, isShared } from '../sim/controller.ts';
import { commonPrefix, hex32 } from '../topology/ids.ts';
import { Card, fmt, useSim } from '../common.tsx';
import { C } from '../theme.ts';

const zoom = (what: 'victim' | 'node', node?: number) => window.dispatchEvent(new CustomEvent('rtct-zoom', { detail: { what, node } }));

export const NodePanel = () => {
  useSim();
  const ctrl = controller;
  const net = ctrl.net;
  const i = ctrl.selected;
  if (i === null || !net.nodes[i]) {
    return (
      <Card title="Вузол не вибрано">
        <Text size="xs" c="dimmed">
          Клацніть вузол на карті, щоб побачити його перевірки, вердикти й таблицю маршрутизації. Окремі вузли видно, коли групу розкрито до кінця.
        </Text>
        <Group mt={8} gap={6}>
          <Button size="xs" variant="light" leftSection={<IconTarget size={15} />} onClick={() => ctrl.select(net.victim)}>
            Вибрати жертву
          </Button>
        </Group>
      </Card>
    );
  }
  const n = net.nodes[i];
  const v = net.nodes[net.victim].id;
  const H = ctrl.hierarchy;
  const g = H.locate(n.id >>> 0);
  const groupHex = H.hex(g);
  const groupBits = H.prefixBits(g);
  const isVictim = i === net.victim;
  const table = isVictim ? net.routingTable() : n.alive ? ctrl.overlay.contacts[i] : [];
  const route = !isVictim && n.alive ? ctrl.routeToVictim(i) : [];
  const hist = [...(ctrl.history.get(i) ?? [])].reverse().slice(0, 14);
  const fresh = Number.isFinite(n.lastOk) ? net.now - n.lastOk : Infinity;
  const shared = isShared(net) ? net : null;
  // shared check: a table entry is usable only with the token of the latest resolved pulse
  const tokenText = (j: number): string => {
    if (!shared) return Number.isFinite(net.nodes[j].lastOk) ? `${fmt(net.now - net.nodes[j].lastOk, 0)} с` : '—';
    const tk = shared.tokenOf(j);
    if (!Number.isFinite(tk)) return 'немає';
    return `${shared.usable(j) ? 'чинний' : 'застарілий'}, ${fmt(net.now - tk, 0)} с`;
  };
  const kindLabel = { check: 'перевірка', ok: 'вчасно', miss: 'пропуск', evict: 'вилучення', join: 'повторний вхід' };
  const kindColor = { check: '#9c9c9c', ok: C.ok, miss: C.miss, evict: C.evict, join: '#efefef' };
  return (
    <>
      <Card
        title={<span style={{ color: isVictim ? C.victim : n.sybil ? C.sybil : C.ink }}>{isVictim ? 'Жертва затемнення' : n.sybil ? `Ідентичність Сивілли, ресурс входу №${n.resource + 1}` : 'Чесний вузол'}</span>}
       
      >
        <div className="kv">
          <span>ідентифікатор</span>
          <span className="mono">{hex32(n.id)}</span>
          <span>група на карті (префікс)</span>
          <span><span className="mono">{groupHex}</span> ({groupBits} біт)</span>
          {!isVictim && (
            <>
              <span>спільний префікс із жертвою</span>
              <span>{commonPrefix(n.id, v)} біт</span>
            </>
          )}
          <span>стан</span>
          <span>{n.alive ? 'у мережі' : 'вилучено'}</span>
          {shared ? (
            <>
              <span>токен останньої пройденої перевірки</span>
              <span>{tokenText(i)}</span>
              <span>квота впливу (перевірки за 24 год)</span>
              <span>{shared.quotaOf(i)}</span>
            </>
          ) : (
            <>
              <span>вік вердикту «вчасно» / t_valid</span>
              <span>
                {Number.isFinite(fresh) ? `${fmt(fresh, 0)} с` : '—'} / {fmt(ctrl.tValid, 1)} с
              </span>
            </>
          )}
          <span>пропусків поспіль / j*</span>
          <span>
            {ctrl.obs.streak(i)} / {CAL.jStar}
          </span>
          <span>вилучень від початку прогону</span>
          <span>{n.evictions}</span>
        </div>
        <Group mt={8} gap={6}>
          <Button size="xs" variant="light" leftSection={<IconZoomIn size={15} />} onClick={() => zoom('node', i)}>
            Наблизити
          </Button>
          <Button size="xs" variant="subtle" color="gray" leftSection={<IconX size={15} />} onClick={() => ctrl.select(null)}>
            Зняти вибір
          </Button>
        </Group>
      </Card>
      <Card title="Останні події вузла" sub="модельний час, нові зверху">
        {hist.length === 0 ? (
          <Text size="xs" c="dimmed">
            Подій ще не було.
          </Text>
        ) : (
          <Table fz="xs" verticalSpacing={2} className="tabular">
            <Table.Tbody>
              {hist.map((h, j) => (
                <Table.Tr key={j}>
                  <Table.Td c="dimmed">{fmt(h.t / 3600, 3)} год</Table.Td>
                  <Table.Td style={{ color: kindColor[h.kind] }}>
                    {kindLabel[h.kind]}
                    {h.kind === 'check' ? (shared ? ' (спільна)' : h.isEvent !== undefined ? (h.isEvent ? ' (подієва)' : ' (резидентна)') : '') : ''}
                  </Table.Td>
                  <Table.Td ta="right">{h.rt !== undefined && Number.isFinite(h.rt) ? `${fmt(h.rt, 2)} с` : ''}</Table.Td>
                </Table.Tr>
              ))}
            </Table.Tbody>
          </Table>
        )}
      </Card>
      {route.length > 1 && (
        <Card title="Маршрут пошуку до жертви" sub="жадібно: на кожному кроці — контакт, найближчий за XOR до ідентифікатора жертви">
          <Group gap={4}>
            {route.map((j, h) => (
              <Text key={h} span size="xs" fw={600} style={{ color: j === net.victim ? C.victim : net.nodes[j].sybil ? C.sybil : '#f5d76e', cursor: 'pointer' }} onClick={() => ctrl.select(j)}>
                {h > 0 && '→ '}
                {j === net.victim ? 'жертва' : net.nodes[j].sybil ? 'Сивілла' : 'чесний'}
              </Text>
            ))}
          </Group>
          <Text size="xs" c="dimmed" mt={4}>
            {route.some((j) => net.nodes[j].sybil)
              ? 'Маршрут проходить через ідентичності Сивілли: біля жертви вони займають найближчі за XOR позиції, тому останні кроки пошуку потрапляють до супротивника.'
              : 'Маршрут не проходить через ідентичності Сивілли.'}
          </Text>
        </Card>
      )}
      <Card
        title={isVictim ? 'Таблиця маршрутизації жертви' : 'Контакти вузла (за правилом k-кошиків)'}
        sub={isVictim ? `${net.cfg.bucket} найближчих до неї вузлів, що зараз у мережі (як у моделі)${shared ? '; пошук іде лише до записів із чинним токеном' : ''}` : 'до двох найближчих за XOR у кожному кошику; модель мережі використовує лише таблицю жертви'}
       
      >
        <Table fz="xs" verticalSpacing={2} className="tabular">
          <Table.Thead>
            <Table.Tr>
              <Table.Th>#</Table.Th>
              <Table.Th>вузол</Table.Th>
              <Table.Th ta="right">спільний префікс</Table.Th>
              <Table.Th ta="right">{shared ? 'токен перевірки' : 'вік вердикту «вчасно»'}</Table.Th>
            </Table.Tr>
          </Table.Thead>
          <Table.Tbody>
            {table.map((j, r) => {
              const m = net.nodes[j];
              return (
                <Table.Tr key={j} style={{ cursor: 'pointer' }} onClick={() => ctrl.select(j)}>
                  <Table.Td>{r + 1}</Table.Td>
                  <Table.Td style={{ color: m.sybil ? C.sybil : '#c9c9c9' }}>{m.sybil ? 'Сивілла' : 'чесний'}</Table.Td>
                  <Table.Td ta="right">{commonPrefix(m.id, n.id)} біт</Table.Td>
                  <Table.Td ta="right" c={shared && !shared.usable(j) ? 'dimmed' : undefined}>{tokenText(j)}</Table.Td>
                </Table.Tr>
              );
            })}
          </Table.Tbody>
        </Table>
      </Card>
    </>
  );
};
