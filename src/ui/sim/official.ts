// Official run outputs, read-only. The official set is the one the committed figures cite
// (figures/index.json); for every slug the UI uses the run of that code hash and seed.

import { useEffect, useState } from 'react';
import figureIndex from '../../../figures/index.json';

interface Manifest {
  runId: string;
  slug: string;
  title: string;
  result: string;
  prediction: string;
  codeHash: string;
  dirty: boolean;
  seed: number;
  params: Record<string, unknown>;
}

const manifests = import.meta.glob<Manifest>('../../../runs/*/manifest.json', { eager: true, import: 'default' });
const outputs = import.meta.glob<unknown>('../../../runs/*/output.json', { import: 'default' });

// A slug can have runs of several code hashes and seeds; the official one is the run a committed figure
// cites (series of 2026-12-06: seed 20261206; shared-check series: seed 20261210).
const figureRunIds = new Set(Object.values(figureIndex as Record<string, { runId: string }>).map((f) => f.runId));

export interface OfficialRun<T> {
  manifest: Manifest;
  load: () => Promise<T>;
}

export function officialRun<T>(slug: string): OfficialRun<T> | null {
  for (const [path, m] of Object.entries(manifests)) {
    if (m.slug === slug && figureRunIds.has(m.runId) && !m.dirty) {
      const out = outputs[path.replace('manifest.json', 'output.json')];
      if (out) return { manifest: m, load: () => out() as Promise<T> };
    }
  }
  return null;
}

export interface ReferencePoint {
  epsMax: number;
  mBoundary: number;
  mStar: number;
  t1: number;
  deltaStar: number;
  aH: number;
  kCrit: number;
  tEvictHours: number;
  tValidMin: number;
  burstToResident: number;
  detection6h: number;
  dailyCost1e6: { meanLoad: number; channels: number; rent: number; energy: number };
}

export interface CapacityScaling {
  aH: number;
  kCrit: number;
  asymptoticSlope: number;
  slopeToAh: number;
  rows: { k: number; a: number; channels: number; meanBusy: number; sqrt: [number, number] }[];
}

export interface CostDecomposition {
  meanLoad: number;
  compute: { gamma: number; channels: number; rentPerDay: number; energyPerDay: number; totalPerDay: number }[];
  grey: { channels: number; rentPerDay: number; energyPerDay: number };
  tEvictHours: number;
  sustained: { tRegenHours: number; measuredShare: number; predictedShare: number; evictionsPerResourcePerDay: number }[];
}

export interface FeasibleRegion {
  reference: { m: number; lambdaPerHour: number; epsMax: number; mBoundary: number };
  optimum: { J: number; m: number; lambda: number; dMin: number; lambdaPerHour: number; atResponseTimeBoundary: boolean };
  bestInterior: { J: number; m: number; lambdaPerHour: number };
  mStat: number;
  deltaMinAtMStat: number;
  map: { lambdaPerHour: number; mMaxFeasible: number; mBestAtLambda: number; JBest: number }[];
  daa: { targetSeconds: number; m: number; deltaMin: number; feasible: boolean; J: number; JBestAtSameLambda: number }[];
}

export interface ScheduleRow {
  schedule: string;
  k: number;
  sigma: number;
  delta: number;
  m: number;
  meanLoad: number;
  full: { channels: number; meanBusy: number; missRate: number };
  survive: { channels: number; policy: string };
}

export interface DerivativeAttacks {
  lambdaEqPerHour: number;
  rows: ({ method: string; channels: number; lambdaPerHour: number } & Record<string, number | string>)[];
}



/** Load an official run output once; null until loaded or if the run is absent. */
export function useOfficial<T>(slug: string): { runId: string; prediction: string; data: T } | null {
  const [state, setState] = useState<{ runId: string; prediction: string; data: T } | null>(null);
  useEffect(() => {
    const run = officialRun<T>(slug);
    if (!run) return;
    let live = true;
    run.load().then((data) => live && setState({ runId: run.manifest.runId, prediction: run.manifest.prediction, data }));
    return () => {
      live = false;
    };
  }, [slug]);
  return state;
}
