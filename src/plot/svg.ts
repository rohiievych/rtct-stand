// Minimal dependency-free SVG line charts in a monochrome print style for the dissertation.

export interface Series {
  label: string;
  points: [number, number][];
  dash?: string; // SVG dash pattern
  marker?: 'circle' | 'square' | 'triangle' | 'diamond' | 'none';
  gray?: number; // 0 = black, 1 = white
  width?: number;
}

export interface Chart {
  xLabel: string;
  yLabel: string;
  xLog?: boolean;
  yLog?: boolean;
  xRange?: [number, number];
  yRange?: [number, number];
  series: Series[];
  hLines?: { y: number; label: string; labelAt?: 'left' | 'right' }[];
  vLines?: { x: number; label: string }[];
  legend?: 'top-left' | 'top-right' | 'bottom-right' | 'bottom-left' | 'below';
  width?: number;
  height?: number;
}

const FONT = "'Times New Roman', 'Liberation Serif', serif";

const esc = (s: string): string => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');

// Text with subscripts and superscripts: "M_res", "Δ_min", "k_{crit}" render the part after "_" as a subscript,
// "2^m", "h_1^min" the part after "^" as a superscript.
// Uses dy shifts (not baseline-shift) so that office suites render it too.
const rich = (s: string): string => {
  const re = /([_^])(\{[^}]*\}|[\p{L}\p{N}]+)/gu;
  let out = '';
  let last = 0;
  for (const m of s.matchAll(re)) {
    const part = m[2].startsWith('{') ? m[2].slice(1, -1) : m[2];
    const d = m[1] === '_' ? 0.3 : -0.45;
    out += esc(s.slice(last, m.index)) + `<tspan dy="${d}em" font-size="75%">${esc(part)}</tspan><tspan dy="${-d}em">​</tspan>`;
    last = (m.index ?? 0) + m[0].length;
  }
  return out + esc(s.slice(last));
};

const fmtTick = (v: number): string => {
  if (v === 0) return '0';
  const a = Math.abs(v);
  if (a >= 1e5 || a < 1e-3) {
    const e = Math.floor(Math.log10(a));
    const m = v / 10 ** e;
    const mant = Math.abs(m - 1) < 1e-9 ? '' : `${m.toFixed(1).replace('.', ',')}·`;
    return `${mant}10^${e}`;
  }
  const s = Number(v.toPrecision(6)).toString();
  return s.replace('.', ',');
};

// Tick label with superscript exponents rendered as tspans.
const tickText = (v: number): string => {
  const t = fmtTick(v);
  const i = t.indexOf('^');
  if (i < 0) return esc(t);
  return `${esc(t.slice(0, i))}<tspan baseline-shift="super" font-size="75%">${esc(t.slice(i + 1))}</tspan>`;
};

const niceLinearTicks = (lo: number, hi: number, n = 6): number[] => {
  const span = hi - lo || 1;
  const raw = span / n;
  const p = 10 ** Math.floor(Math.log10(raw));
  const step = [1, 2, 2.5, 5, 10].map((m) => m * p).find((s) => span / s <= n) ?? 10 * p;
  const out: number[] = [];
  for (let v = Math.ceil(lo / step) * step; v <= hi + step * 1e-9; v += step) out.push(Math.abs(v) < step * 1e-9 ? 0 : v);
  return out;
};

const logTicks = (lo: number, hi: number): number[] => {
  const out: number[] = [];
  for (let e = Math.floor(Math.log10(lo)); e <= Math.ceil(Math.log10(hi)); e++) {
    const v = 10 ** e;
    if (v >= lo * 0.999 && v <= hi * 1.001) out.push(v);
  }
  if (out.length < 3) {
    const extra: number[] = [];
    for (let e = Math.floor(Math.log10(lo)); e <= Math.ceil(Math.log10(hi)); e++)
      for (const m of [2, 5]) {
        const v = m * 10 ** e;
        if (v >= lo && v <= hi) extra.push(v);
      }
    return [...out, ...extra].sort((a, b) => a - b);
  }
  return out;
};

const marker = (kind: Series['marker'], x: number, y: number, fill: string): string => {
  const s = 3.2;
  switch (kind) {
    case 'circle':
      return `<circle cx="${x}" cy="${y}" r="${s}" fill="${fill}" stroke="black" stroke-width="0.8"/>`;
    case 'square':
      return `<rect x="${x - s}" y="${y - s}" width="${2 * s}" height="${2 * s}" fill="${fill}" stroke="black" stroke-width="0.8"/>`;
    case 'triangle':
      return `<path d="M${x},${y - s * 1.2} L${x + s * 1.1},${y + s * 0.8} L${x - s * 1.1},${y + s * 0.8} Z" fill="${fill}" stroke="black" stroke-width="0.8"/>`;
    case 'diamond':
      return `<path d="M${x},${y - s * 1.3} L${x + s},${y} L${x},${y + s * 1.3} L${x - s},${y} Z" fill="${fill}" stroke="black" stroke-width="0.8"/>`;
    default:
      return '';
  }
};

export const lineChart = (c: Chart): string => {
  const W = c.width ?? 640;
  const H = c.height ?? 400;
  const L = 74;
  const R = 18;
  const T = 16;
  const B = 56;
  const pts = c.series.flatMap((s) => s.points).filter(([x, y]) => Number.isFinite(x) && Number.isFinite(y));
  const xs = pts.map((p) => p[0]).concat(c.vLines?.map((v) => v.x) ?? []);
  const ys = pts.map((p) => p[1]).concat(c.hLines?.map((h) => h.y) ?? []);
  let [x0, x1] = c.xRange ?? [Math.min(...xs), Math.max(...xs)];
  let [y0, y1] = c.yRange ?? [Math.min(...ys), Math.max(...ys)];
  if (!c.yRange && !c.yLog) {
    const pad = (y1 - y0) * 0.06 || 1;
    y0 = y0 >= 0 && y0 - pad < 0 ? 0 : y0 - pad;
    y1 += pad;
  }
  if (c.yLog && !c.yRange) {
    y0 = 10 ** Math.floor(Math.log10(y0));
    y1 = 10 ** Math.ceil(Math.log10(y1));
  }
  if (c.xLog && !c.xRange) {
    x0 = x0 / 1.15;
    x1 = x1 * 1.15;
  }
  const fx = (x: number): number =>
    c.xLog ? L + ((Math.log10(x) - Math.log10(x0)) / (Math.log10(x1) - Math.log10(x0))) * (W - L - R) : L + ((x - x0) / (x1 - x0 || 1)) * (W - L - R);
  const fy = (y: number): number =>
    c.yLog ? H - B - ((Math.log10(y) - Math.log10(y0)) / (Math.log10(y1) - Math.log10(y0))) * (H - B - T) : H - B - ((y - y0) / (y1 - y0 || 1)) * (H - B - T);
  const o: string[] = [];
  // 'below': legend in two columns under the x-axis label, the plot area keeps its size
  const belowRows = c.legend === 'below' ? Math.ceil(c.series.length / 2) : 0;
  const HH = H + (belowRows ? belowRows * 18 + 10 : 0);
  o.push(`<svg xmlns="http://www.w3.org/2000/svg" width="${W}" height="${HH}" viewBox="0 0 ${W} ${HH}" font-family="${FONT}" font-size="13">`);
  o.push(`<rect width="${W}" height="${HH}" fill="white"/>`);
  const xt = c.xLog ? logTicks(x0, x1) : niceLinearTicks(x0, x1);
  const yt = c.yLog ? logTicks(y0, y1) : niceLinearTicks(y0, y1);
  for (const v of xt) {
    const x = fx(v);
    o.push(`<line x1="${x}" y1="${T}" x2="${x}" y2="${H - B}" stroke="#e3e3e3"/>`);
    o.push(`<text x="${x}" y="${H - B + 18}" text-anchor="middle">${tickText(v)}</text>`);
  }
  for (const v of yt) {
    const y = fy(v);
    o.push(`<line x1="${L}" y1="${y}" x2="${W - R}" y2="${y}" stroke="#e3e3e3"/>`);
    o.push(`<text x="${L - 6}" y="${y + 4}" text-anchor="end">${tickText(v)}</text>`);
  }
  o.push(`<rect x="${L}" y="${T}" width="${W - L - R}" height="${H - B - T}" fill="none" stroke="black"/>`);
  o.push(`<text x="${(L + W - R) / 2}" y="${H - 14}" text-anchor="middle">${rich(c.xLabel)}</text>`);
  o.push(`<text transform="translate(18,${(T + H - B) / 2}) rotate(-90)" text-anchor="middle">${rich(c.yLabel)}</text>`);
  for (const h of c.hLines ?? []) {
    const y = fy(h.y);
    o.push(`<line x1="${L}" y1="${y}" x2="${W - R}" y2="${y}" stroke="black" stroke-dasharray="2,3"/>`);
    o.push(h.labelAt === 'left' ? `<text x="${L + 24}" y="${y + 13}" font-size="11">${rich(h.label)}</text>` : `<text x="${W - R - 4}" y="${y - 4}" text-anchor="end" font-size="11">${rich(h.label)}</text>`);
  }
  for (const v of c.vLines ?? []) {
    const x = fx(v.x);
    o.push(`<line x1="${x}" y1="${T}" x2="${x}" y2="${H - B}" stroke="black" stroke-dasharray="2,3"/>`);
    o.push(`<text x="${x + 4}" y="${T + 12}" font-size="11">${rich(v.label)}</text>`);
  }
  o.push(`<clipPath id="plot"><rect x="${L}" y="${T}" width="${W - L - R}" height="${H - B - T}"/></clipPath>`);
  c.series.forEach((s) => {
    const p = s.points.filter(([x, y]) => Number.isFinite(x) && Number.isFinite(y) && (!c.yLog || y > 0) && (!c.xLog || x > 0));
    const g = Math.round((s.gray ?? 0) * 255);
    const col = `rgb(${g},${g},${g})`;
    if (p.length > 1) {
      const d = p.map(([x, y], i) => `${i ? 'L' : 'M'}${fx(x).toFixed(2)},${fy(y).toFixed(2)}`).join(' ');
      o.push(`<path d="${d}" fill="none" stroke="${col}" stroke-width="${s.width ?? 1.4}"${s.dash ? ` stroke-dasharray="${s.dash}"` : ''} clip-path="url(#plot)"/>`);
    }
    if (s.marker && s.marker !== 'none') for (const [x, y] of p) o.push(marker(s.marker, fx(x), fy(y), s.gray !== undefined && s.gray > 0.5 ? 'white' : col));
  });
  // legend
  const lh = 18;
  if (belowRows) {
    const colW = (W - L - R) / 2;
    c.series.forEach((s, i) => {
      const x = L + (i % 2) * colW;
      const y = H + 4 + Math.floor(i / 2) * lh;
      const g = Math.round((s.gray ?? 0) * 255);
      const col = `rgb(${g},${g},${g})`;
      o.push(`<line x1="${x + 6}" y1="${y}" x2="${x + 32}" y2="${y}" stroke="${col}" stroke-width="${s.width ?? 1.4}"${s.dash ? ` stroke-dasharray="${s.dash}"` : ''}/>`);
      if (s.marker && s.marker !== 'none') o.push(marker(s.marker, x + 19, y, s.gray !== undefined && s.gray > 0.5 ? 'white' : col));
      o.push(`<text x="${x + 38}" y="${y + 4}">${rich(s.label)}</text>`);
    });
    o.push('</svg>');
    return o.join('\n');
  }
  const lw = Math.max(...c.series.map((s) => s.label.length)) * 6.6 + 44;
  const pos = c.legend ?? 'top-left';
  const lx = pos.endsWith('left') ? L + 8 : W - R - lw - 8;
  const ly = pos.startsWith('top') ? T + 8 : H - B - 8 - lh * c.series.length - 6;
  o.push(`<rect x="${lx}" y="${ly}" width="${lw}" height="${lh * c.series.length + 6}" fill="white" stroke="#999" stroke-width="0.6"/>`);
  c.series.forEach((s, i) => {
    const y = ly + 12 + i * lh;
    const g = Math.round((s.gray ?? 0) * 255);
    const col = `rgb(${g},${g},${g})`;
    o.push(`<line x1="${lx + 6}" y1="${y}" x2="${lx + 32}" y2="${y}" stroke="${col}" stroke-width="${s.width ?? 1.4}"${s.dash ? ` stroke-dasharray="${s.dash}"` : ''}/>`);
    if (s.marker && s.marker !== 'none') o.push(marker(s.marker, lx + 19, y, s.gray !== undefined && s.gray > 0.5 ? 'white' : col));
    o.push(`<text x="${lx + 38}" y="${y + 4}">${rich(s.label)}</text>`);
  });
  o.push('</svg>');
  return o.join('\n');
};

// Grey-scale map of z over a regular (x, y) grid with line overlays, for the feasible-region figures.
export interface HeatChart {
  xLabel: string;
  yLabel: string;
  zLabel: string;
  x: number[]; // cell centres, increasing, equal steps
  y: number[];
  z: (number | null)[][]; // z[iy][ix]
  overlays: Series[];
  points?: { x: number; y: number; label: string; marker?: Series['marker'] }[];
  hLines?: { y: number; label: string }[];
  vLines?: { x: number; label: string }[];
  legend?: 'top-left' | 'top-right' | 'bottom-right' | 'bottom-left';
  width?: number;
  height?: number;
}

export const heatMap = (c: HeatChart): string => {
  const W = c.width ?? 640;
  const H = c.height ?? 420;
  const L = 74;
  const R = 92;
  const T = 16;
  const B = 56;
  const dx = c.x[1] - c.x[0];
  const dy = c.y[1] - c.y[0];
  const x0 = c.x[0] - dx / 2;
  const x1 = c.x[c.x.length - 1] + dx / 2;
  const y0 = c.y[0] - dy / 2;
  const y1 = c.y[c.y.length - 1] + dy / 2;
  const fx = (x: number): number => L + ((x - x0) / (x1 - x0)) * (W - L - R);
  const fy = (y: number): number => H - B - ((y - y0) / (y1 - y0)) * (H - B - T);
  const zs = c.z.flat().filter((v): v is number => v !== null && Number.isFinite(v));
  const zMin = Math.min(...zs);
  const zMax = Math.max(...zs);
  // low z light, high z dark (sequential, one hue)
  const shade = (v: number): string => {
    const g = Math.round(245 - ((v - zMin) / (zMax - zMin || 1)) * 175);
    return `rgb(${g},${g},${g})`;
  };
  const o: string[] = [];
  o.push(`<svg xmlns="http://www.w3.org/2000/svg" width="${W}" height="${H}" viewBox="0 0 ${W} ${H}" font-family="${FONT}" font-size="13">`);
  o.push(`<rect width="${W}" height="${H}" fill="white"/>`);
  const cw = fx(c.x[0] + dx) - fx(c.x[0]);
  const ch = fy(c.y[0]) - fy(c.y[0] + dy);
  c.z.forEach((row, iy) =>
    row.forEach((v, ix) => {
      if (v === null || !Number.isFinite(v)) return;
      o.push(`<rect x="${(fx(c.x[ix]) - cw / 2).toFixed(2)}" y="${(fy(c.y[iy]) - ch / 2).toFixed(2)}" width="${(cw + 0.3).toFixed(2)}" height="${(ch + 0.3).toFixed(2)}" fill="${shade(v)}"/>`);
    }),
  );
  for (const v of niceLinearTicks(x0, x1)) {
    if (v < x0 || v > x1) continue;
    o.push(`<text x="${fx(v)}" y="${H - B + 18}" text-anchor="middle">${tickText(v)}</text>`);
    o.push(`<line x1="${fx(v)}" y1="${H - B}" x2="${fx(v)}" y2="${H - B + 4}" stroke="black"/>`);
  }
  for (const v of niceLinearTicks(y0, y1)) {
    if (v < y0 || v > y1) continue;
    o.push(`<text x="${L - 6}" y="${fy(v) + 4}" text-anchor="end">${tickText(v)}</text>`);
    o.push(`<line x1="${L - 4}" y1="${fy(v)}" x2="${L}" y2="${fy(v)}" stroke="black"/>`);
  }
  o.push(`<rect x="${L}" y="${T}" width="${W - L - R}" height="${H - B - T}" fill="none" stroke="black"/>`);
  o.push(`<text x="${(L + W - R) / 2}" y="${H - 14}" text-anchor="middle">${rich(c.xLabel)}</text>`);
  o.push(`<text transform="translate(18,${(T + H - B) / 2}) rotate(-90)" text-anchor="middle">${rich(c.yLabel)}</text>`);
  o.push(`<clipPath id="hplot"><rect x="${L}" y="${T}" width="${W - L - R}" height="${H - B - T}"/></clipPath>`);
  for (const h of c.hLines ?? []) {
    o.push(`<line x1="${L}" y1="${fy(h.y)}" x2="${W - R}" y2="${fy(h.y)}" stroke="black" stroke-dasharray="2,3"/>`);
    o.push(`<text x="${W - R - 4}" y="${fy(h.y) - 4}" text-anchor="end" font-size="11">${rich(h.label)}</text>`);
  }
  for (const v of c.vLines ?? []) {
    o.push(`<line x1="${fx(v.x)}" y1="${T}" x2="${fx(v.x)}" y2="${H - B}" stroke="black" stroke-dasharray="2,3"/>`);
    o.push(`<text x="${fx(v.x) - 4}" y="${H - B - 6}" text-anchor="end" font-size="11">${rich(v.label)}</text>`);
  }
  for (const s of c.overlays) {
    const p = s.points.filter(([x, y]) => Number.isFinite(x) && Number.isFinite(y));
    if (p.length < 2) continue;
    const g = Math.round((s.gray ?? 0) * 255);
    const d = p.map(([x, y], i) => `${i ? 'L' : 'M'}${fx(x).toFixed(2)},${fy(y).toFixed(2)}`).join(' ');
    o.push(`<path d="${d}" fill="none" stroke="white" stroke-width="${(s.width ?? 1.6) + 2}" clip-path="url(#hplot)"/>`);
    o.push(`<path d="${d}" fill="none" stroke="rgb(${g},${g},${g})" stroke-width="${s.width ?? 1.6}"${s.dash ? ` stroke-dasharray="${s.dash}"` : ''} clip-path="url(#hplot)"/>`);
  }
  for (const p of c.points ?? []) o.push(marker(p.marker ?? 'diamond', fx(p.x), fy(p.y), 'white'));
  // colour bar
  const bx = W - R + 18;
  const bw = 14;
  const steps = 40;
  for (let i = 0; i < steps; i++) {
    const v = zMin + ((i + 0.5) / steps) * (zMax - zMin);
    const yTop = H - B - ((i + 1) / steps) * (H - B - T);
    o.push(`<rect x="${bx}" y="${yTop.toFixed(2)}" width="${bw}" height="${((H - B - T) / steps + 0.3).toFixed(2)}" fill="${shade(v)}"/>`);
  }
  o.push(`<rect x="${bx}" y="${T}" width="${bw}" height="${H - B - T}" fill="none" stroke="black" stroke-width="0.6"/>`);
  for (const v of niceLinearTicks(zMin, zMax, 4)) {
    if (v < zMin || v > zMax) continue;
    const y = H - B - ((v - zMin) / (zMax - zMin)) * (H - B - T);
    o.push(`<text x="${bx + bw + 4}" y="${y + 4}" font-size="11">${tickText(v)}</text>`);
  }
  o.push(`<text transform="translate(${W - 8},${(T + H - B) / 2}) rotate(-90)" text-anchor="middle" font-size="12">${rich(c.zLabel)}</text>`);
  // legend of overlays and points
  const items = [...c.overlays.map((s) => ({ s, label: s.label })), ...(c.points ?? []).map((p) => ({ s: { label: p.label, points: [], marker: p.marker ?? 'diamond', gray: 1 } as Series, label: p.label }))];
  const lh = 18;
  const lw = Math.max(...items.map((i) => i.label.length)) * 6.6 + 44;
  const pos = c.legend ?? 'top-left';
  const lx = pos.endsWith('left') ? L + 8 : W - R - lw - 8;
  const ly = pos.startsWith('top') ? T + 8 : H - B - 8 - lh * items.length - 6;
  o.push(`<rect x="${lx}" y="${ly}" width="${lw}" height="${lh * items.length + 6}" fill="white" stroke="#999" stroke-width="0.6"/>`);
  items.forEach(({ s, label }, i) => {
    const y = ly + 12 + i * lh;
    const g = Math.round((s.gray ?? 0) * 255);
    if (s.points.length || !s.marker || s.marker === 'none') o.push(`<line x1="${lx + 6}" y1="${y}" x2="${lx + 32}" y2="${y}" stroke="rgb(${g},${g},${g})" stroke-width="${s.width ?? 1.6}"${s.dash ? ` stroke-dasharray="${s.dash}"` : ''}/>`);
    else o.push(marker(s.marker, lx + 19, y, 'white'));
    o.push(`<text x="${lx + 38}" y="${y + 4}">${rich(label)}</text>`);
  });
  o.push('</svg>');
  return o.join('\n');
};
