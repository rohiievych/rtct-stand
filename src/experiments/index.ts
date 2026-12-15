import type { Experiment } from './types.ts';
import { reference } from './reference.ts';
import { selfCheck } from './selfcheck.ts';
import { scheduleComparison, deadlineAblation, complexityAblation, falsePositives, bootDelay } from './result1.ts';
import { capacityScaling, costDecomposition } from './result2.ts';
import { feasibleRegion } from './result3.ts';
import { derivativeAttacks } from './attacks.ts';
import { sharedControl, sharedVsIndependent, hardwareAdvantage, quotaRotation, honestMajority, rentalOnDemand } from './shared.ts';
import { feasibleRegionShared, beaconSkew, honestChurnQuota, quotaRetention } from './shared-design.ts';
import { eclipseShared } from './shared-attacks.ts';
import { holdRentHandoff, committeeLarge } from './shared-followup.ts';

export const experiments: Experiment[] = [
  reference,
  selfCheck,
  scheduleComparison,
  deadlineAblation,
  complexityAblation,
  falsePositives,
  bootDelay,
  capacityScaling,
  costDecomposition,
  feasibleRegion,
  derivativeAttacks,
  // shared-check concept (seed 20261210)
  sharedControl,
  sharedVsIndependent,
  hardwareAdvantage,
  quotaRotation,
  honestMajority,
  rentalOnDemand,
  feasibleRegionShared,
  beaconSkew,
  honestChurnQuota,
  eclipseShared,
  quotaRetention,
  holdRentHandoff,
  committeeLarge,
];
