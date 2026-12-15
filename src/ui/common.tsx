import { useEffect, useRef, useSyncExternalStore, type ReactNode } from 'react';
import { Badge, Group, Paper, Text, Title, Tooltip } from '@mantine/core';
import * as Plot from '@observablehq/plot';
import type { Icon } from '@tabler/icons-react';
import { controller } from './sim/controller.ts';

/** Re-render on controller updates (throttled by the controller). */
export const useSim = (): number => useSyncExternalStore(controller.subscribe, controller.getVersion);

export const fmt = (x: number, d = 3): string =>
  Number.isFinite(x) ? x.toLocaleString('uk-UA', { maximumFractionDigits: d, minimumFractionDigits: 0 }) : '—';

export const fmtExp = (x: number, d = 2): string => {
  if (!Number.isFinite(x)) return '—';
  if (x === 0) return '0';
  const e = Math.floor(Math.log10(Math.abs(x)));
  if (e >= -2 && e < 5) return fmt(x, d + Math.max(0, -e));
  const m = x / 10 ** e;
  const sup = String(e).replace(/[-0-9]/g, (c) => '⁻⁰¹²³⁴⁵⁶⁷⁸⁹'['-0123456789'.indexOf(c)]);
  return `${fmt(m, d)}·10${sup}`;
};

export const fmtTime = (s: number): string => {
  const h = Math.floor(s / 3600);
  const m = Math.floor((s % 3600) / 60);
  const sec = Math.floor(s % 60);
  return `${h} год ${String(m).padStart(2, '0')} хв ${String(sec).padStart(2, '0')} с`;
};

/** Official run behind a chart or table: its runId (the only numbers the dissertation cites), prediction in the tooltip. */
export const Prov = ({ runId, note }: { kind: 'run'; runId: string; note?: string }) => {
  const label = `прогін ${runId}`;
  const tip = 'Дані з офіційного прогону командного рядка; ідентифікатор прогону відтворює їх.';
  const color = 'dark.2';
  return (
    <Tooltip label={note ? `${tip} ${note}` : tip} multiline w={320} withArrow>
      <Badge size="xs" variant="outline" color={color} radius="sm" style={{ textTransform: 'none', cursor: 'help' }}>
        {label}
      </Badge>
    </Tooltip>
  );
};

/** A label with a small leading icon (field and section headings). */
export const Lbl = ({ icon: I, children }: { icon: Icon; children: ReactNode }) => (
  <span style={{ display: 'inline-flex', alignItems: 'center', gap: 6 }}>
    <I size={15} stroke={1.7} color="#9c9c9c" style={{ flex: 'none' }} aria-hidden />
    <span>{children}</span>
  </span>
);

/** Panel card. `prov` holds the official-run badge (runId), `foot` a footnote such as the formula behind a curve. */
export const Card = ({ title, prov, children, sub, foot }: { title: ReactNode; prov?: ReactNode; sub?: ReactNode; foot?: ReactNode; children: ReactNode }) => (
  <Paper p="sm" radius="md" bg="#141619" withBorder style={{ borderColor: '#23262b' }}>
    <div style={{ marginBottom: 6 }}>
      <Title order={6} c="#efefef" fw={600} style={{ fontSize: 13.5, lineHeight: 1.3 }}>
        {title}
      </Title>
      {sub && (
        <Text size="xs" c="dimmed" mt={2}>
          {sub}
        </Text>
      )}
      {prov && (
        <Group gap={4} mt={4}>
          {prov}
        </Group>
      )}
    </div>
    {children}
    {foot && (
      <Text size="10px" c="dimmed" mt={6}>
        {foot}
      </Text>
    )}
  </Paper>
);

/** Observable Plot in React: re-renders when `deps` change. */
export const PlotFigure = ({ make, deps }: { make: () => (SVGSVGElement | HTMLElement) | null; deps: unknown[] }) => {
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    const fig = make();
    el.replaceChildren();
    if (fig) el.append(fig);
    return () => fig?.remove();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, deps);
  return <div ref={ref} className="plot" />;
};

export const plotStyle = { background: 'transparent', color: '#9c9c9c', fontSize: '11px', overflow: 'visible' } as const;

export { Plot };
