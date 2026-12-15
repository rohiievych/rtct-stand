import { referencePoint, CAL, REF, SECONDS_PER_DAY, sqrtStaffing } from '../params.ts';
import type { Experiment } from './types.ts';

// Recomputes the reference design point from calibration (no Monte Carlo).
export const reference: Experiment = {
  slug: 'reference-point',
  title: 'Опорна проєктна точка, перерахована з калібрування',
  result: 'Стенд',
  prediction: 'Перерахунок збігається з таблицею опорної точки (рішення 1–3 від 2026-08-01) у межах округлення.',
  params: { calibration: CAL, reference: REF },
  run: () => {
    const rp = referencePoint();
    const a = 1e6 * rp.aH;
    const channels = Math.ceil(sqrtStaffing(a, 1.64));
    return {
      ...rp,
      dailyCost1e6: {
        meanLoad: a,
        channels,
        rent: channels * CAL.pC * SECONDS_PER_DAY,
        energy: 1e6 * REF.lambda * SECONDS_PER_DAY * 2 ** rp.mStar * CAL.eOpCpu * CAL.pE,
      },
    };
  },
};
