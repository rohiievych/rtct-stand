// Colour roles of the visual stand (dark surface). Identity colours follow a validated categorical
// order; verdict colours are status colours and are always paired with an icon or a text label.

export const C = {
  page: '#0b0b0b',
  surface: '#141619',
  surface2: '#1b1e23',
  ink: '#efefef', // text; also measured values (official runs) in charts, while closed forms are grey dashed
  ink2: '#9c9c9c',
  grid: '#303030',
  axis: '#474747',
  skeleton: 'rgba(156,156,156,0.16)',

  honest: '#8c96a3', // honest node (neutral)
  sybil: '#eb6263', // Sybil identity
  victim: '#338ced', // victim of the eclipse
  routeHonest: '#6aabf1',
  routeSybil: '#eb6263',

  resident: '#d28e05', // resident check in flight
  event: '#00a888', // event check in flight
  ok: '#0aac23', // on-time answer
  miss: '#f18a59', // missed deadline
  evict: '#dc3c3d', // eviction
} as const;

export const FONT = 'system-ui, -apple-system, "Segoe UI", sans-serif';
export const MONO = 'ui-monospace, SFMono-Regular, Menlo, monospace';
