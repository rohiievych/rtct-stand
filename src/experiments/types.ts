export interface Experiment {
  slug: string;
  title: string; // Ukrainian
  result: 'Результат 1' | 'Результат 2' | 'Результат 3' | 'Стенд';
  prediction: string; // Ukrainian, fixed before running
  params: Record<string, unknown>;
  run: (seed: number, log: (s: string) => void) => unknown;
}
