// CLI: node src/run.ts <slug|all> [--seed N] [--out runs]
import { experiments } from './experiments/index.ts';
import { codeVersion, writeRun } from './manifest.ts';

const args = process.argv.slice(2);
const opt = (name: string, def: string): string => {
  const i = args.indexOf(`--${name}`);
  return i >= 0 ? args[i + 1] : def;
};
const which = args[0] ?? 'all';
const seed = Number(opt('seed', '20261206'));
const out = opt('out', 'runs');
const { hash, dirty } = codeVersion();
if (dirty) console.warn('WARNING: working tree has uncommitted changes; runId is marked -dirty and must not be cited.');

const selected = which === 'all' ? experiments : experiments.filter((e) => e.slug === which);
if (selected.length === 0) {
  console.error(`Unknown experiment: ${which}. Known: ${experiments.map((e) => e.slug).join(', ')}`);
  process.exit(1);
}
for (const e of selected) {
  const runId = `${e.slug}-${hash}-${seed}${dirty ? '-dirty' : ''}`;
  const started = new Date();
  const t0 = performance.now();
  console.log(`== ${runId}`);
  const output = e.run(seed, (s) => console.log(`   ${s}`));
  const m = writeRun(out, {
    runId, slug: e.slug, title: e.title, result: e.result, prediction: e.prediction,
    codeHash: hash, dirty, seed, node: process.version, params: e.params,
    startedAt: started.toISOString(), wallSeconds: (performance.now() - t0) / 1000,
  }, output);
  console.log(`   done in ${m.wallSeconds.toFixed(1)} s, sha256 ${m.outputSha256.slice(0, 16)}`);
}
