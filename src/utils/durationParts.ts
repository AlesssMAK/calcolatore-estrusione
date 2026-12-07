// What "Durata Totale" (start of the work left → end of the queue, wall-clock)
// is made of: the production in it, the pauses between orders / sizes, and
// the rest — the line standing still (nights, weekends, warm-up / shutdown,
// "Ferma fino a…").

import type { ScheduleResult } from '../types';

export interface DurationParts {
  production: number;
  pauses: number;
  stopped: number;
}

/** In whole minutes, adding up to the total as shown. Null: nothing but
 *  production in it (the total is the production). */
export function durationParts(
  r: Pick<
    ScheduleResult,
    'totalProductionMinutes' | 'totalGapMinutes' | 'totalDurationMinutes'
  >,
): DurationParts | null {
  const total = Math.max(0, Math.round(r.totalDurationMinutes));
  const production = Math.min(total, Math.max(0, Math.round(r.totalProductionMinutes)));
  const pauses = Math.min(total - production, Math.max(0, Math.round(r.totalGapMinutes)));
  const stopped = total - production - pauses;
  if (pauses + stopped < 1) return null;
  return { production, pauses, stopped };
}
