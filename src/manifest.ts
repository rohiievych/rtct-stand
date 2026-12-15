// Run manifests: every experimental number in the dissertation traces to a runId,
// runId = <experiment slug>-<code hash, 12 hex>-<seed>.

import { createHash } from 'node:crypto';
import { execFileSync } from 'node:child_process';
import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

export interface Manifest {
  runId: string;
  slug: string;
  title: string; // Ukrainian, user-facing
  result: string; // which scientific result the run tests
  prediction: string; // falsifiable prediction stated before the run (Ukrainian)
  codeHash: string;
  dirty: boolean;
  seed: number;
  node: string;
  params: unknown;
  startedAt: string;
  wallSeconds: number;
  outputSha256: string;
}

export const codeVersion = (): { hash: string; dirty: boolean } => {
  try {
    const hash = execFileSync('git', ['rev-parse', 'HEAD'], { encoding: 'utf8' }).trim().slice(0, 12);
    const status = execFileSync('git', ['status', '--porcelain', '--', 'src', 'package.json'], { encoding: 'utf8' });
    return { hash, dirty: status.trim().length > 0 };
  } catch {
    return { hash: 'nogit0000000', dirty: true };
  }
};

// Stable JSON: keys in insertion order, numbers rounded to 12 significant digits so that
// the checksum does not depend on the last ulp of floating-point formatting.
export const stableJson = (value: unknown): string =>
  JSON.stringify(
    value,
    (_k, v) => (typeof v === 'number' && Number.isFinite(v) && !Number.isInteger(v) ? Number(v.toPrecision(12)) : v),
    2,
  );

export const sha256 = (s: string): string => createHash('sha256').update(s).digest('hex');

export const writeRun = (dir: string, manifest: Omit<Manifest, 'outputSha256'>, output: unknown): Manifest => {
  const body = stableJson(output);
  const full: Manifest = { ...manifest, outputSha256: sha256(body) };
  const runDir = join(dir, manifest.runId);
  mkdirSync(runDir, { recursive: true });
  writeFileSync(join(runDir, 'output.json'), body + '\n');
  writeFileSync(join(runDir, 'manifest.json'), stableJson(full) + '\n');
  return full;
};
