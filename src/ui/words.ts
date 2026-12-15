// Small helpers for Ukrainian UI text (shared by React components and the canvas renderer).

/** Ukrainian plural form for an integer count: forms are [one, few, many], e.g. ['вузол', 'вузли', 'вузлів']. */
export const plural = (n: number, forms: readonly [string, string, string]): string => {
  const a = Math.abs(Math.trunc(n));
  const d = a % 10;
  const dd = a % 100;
  if (d === 1 && dd !== 11) return forms[0];
  if (d >= 2 && d <= 4 && (dd < 12 || dd > 14)) return forms[1];
  return forms[2];
};

/** "65 вузлів" etc. */
export const count = (n: number, forms: readonly [string, string, string]): string => `${n.toLocaleString('uk-UA')} ${plural(n, forms)}`;

export const W = {
  node: ['вузол', 'вузли', 'вузлів'],
  subgroup: ['підгрупу', 'підгрупи', 'підгруп'],
  link: ['зв\'язок', 'зв\'язки', 'зв\'язків'],
  field: ['поле', 'поля', 'полів'],
  check: ['перевірка', 'перевірки', 'перевірок'],
  identity: ['ідентичність', 'ідентичності', 'ідентичностей'],
} as const;
