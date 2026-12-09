// An order as its calc's plan has it, at a moment: made already, on the line
// or still to come; when it starts and ends, how long it's made for, how much
// of it is made by then — and the same of each of its sizes. What «Cerca»
// shows of an order found.

import type { ScheduleResult, ScheduleSnapshot, ScheduledOrder } from '../types';
import { calculateTotalProfiles, progressAsOf } from './calculator';

export type PlanState = 'done' | 'running' | 'next';

export interface PlanSize {
  /** Its place in the order (as in the form). */
  idx: number;
  sheets: number;
  length: number;
  state: PlanState;
  /** When it starts — null: begun before the plan was made (or made before). */
  start: Date | null;
  /** When it ends — null: made before the plan was made. */
  end: Date | null;
  /** Production minutes of all of it (0: not known). */
  minutes: number;
  /** Made of it by the moment. */
  produced: number;
}

export interface OrderPlan {
  state: PlanState;
  /** When it starts — null: begun before the plan was made (when, the plan
   *  doesn't keep). */
  start: Date | null;
  end: Date;
  /** Production minutes of all of it. */
  minutes: number;
  /** Pieces (sheets / profiles) — or meters, an order of total meters. */
  unit: 'pieces' | 'meters';
  produced: number;
  total?: number;
  /** Two sizes or more. */
  sizes: PlanSize[];
}

const NO_SNAPSHOT: ScheduleSnapshot = { warmupMinutes: 0, shutdownMinutes: 0 };
const ms = (d: Date | string) => new Date(d).getTime();

/** The order `orderId` of a calc (`result`, and its orders made before:
 *  `completed`) at `at`; null: not in it (added since it was computed).
 *  `snapshot`: the hours it was computed on (what's made by `at` follows). */
export function orderPlan(
  result: Pick<ScheduleResult, 'rows' | 'startAt' | 'endAt' | 'mode'>,
  completed: ScheduledOrder[],
  orderId: string,
  at: Date,
  snapshot: ScheduleSnapshot = NO_SNAPSHOT,
): OrderPlan | null {
  const t = at.getTime();

  const made = completed.find((r) => r.order.id === orderId);
  if (made) {
    const meters = !!made.order.useTotalLength;
    const total = meters ? made.totalLengthM : calculateTotalProfiles(made.order);
    const sizes = (made.order.sizes ?? []).filter((s) => s && (s.sheets || s.length));
    return {
      state: 'done',
      start: new Date(made.start),
      end: new Date(made.end),
      minutes: made.productionMinutes,
      unit: meters ? 'meters' : 'pieces',
      produced: total ?? 0,
      total,
      sizes:
        !meters && sizes.length > 1
          ? sizes.map((s, idx) => ({
              idx,
              sheets: Number(s.sheets) || 0,
              length: Number(s.length) || 0,
              state: 'done' as const,
              start: null,
              end: null,
              minutes: 0,
              produced: Number(s.sheets) || 0,
            }))
          : [],
    };
  }

  const i = result.rows.findIndex((r) => r.order.id === orderId && !r.completed);
  if (i < 0) return null;
  const row = result.rows[i];
  const progress = progressAsOf(result as ScheduleResult, at, snapshot).orders[i];
  const meters = !!row.order.useTotalLength;
  const details = row.sizeDetails ?? [];

  const sizes: PlanSize[] =
    !meters && details.length > 1
      ? details.map((sd, idx) => {
          const produced = Math.min(sd.sheets, progress?.producedCountPerSize?.[idx] ?? 0);
          const over = sd.remainingMinutes < 0.5;
          const state: PlanState =
            over || ms(sd.end) <= t || (sd.sheets > 0 && produced >= sd.sheets)
              ? 'done'
              : ms(sd.start) <= t || produced > 0
                ? 'running'
                : 'next';
          return {
            idx,
            sheets: sd.sheets,
            length: sd.length,
            state,
            start: over || sd.productionMinutes - sd.remainingMinutes >= 0.5 ? null : new Date(sd.start),
            end: over ? null : new Date(sd.end),
            minutes: sd.productionMinutes,
            produced: state === 'done' ? sd.sheets : produced,
          };
        })
      : [];

  let produced: number;
  let total: number | undefined;
  if (meters) {
    total = row.totalLengthM;
    produced = progress?.producedLengthM ?? row.producedLengthM ?? 0;
  } else if (sizes.length > 0) {
    total = sizes.reduce((n, s) => n + s.sheets, 0);
    produced = sizes.reduce((n, s) => n + s.produced, 0);
  } else {
    total = calculateTotalProfiles(row.order);
    produced = progress?.producedCountPerSize?.[0] ?? 0;
  }
  const state: PlanState =
    row.remainingMinutes < 0.5 || ms(row.end) <= t || progress?.done
      ? 'done'
      : ms(row.start) <= t || produced > 0
        ? 'running'
        : 'next';
  if (state === 'done' && total != null) produced = total;
  if (total != null) produced = Math.min(produced, total);

  return {
    state,
    start: row.productionMinutes - row.remainingMinutes >= 0.5 ? null : new Date(row.start),
    end: new Date(row.end),
    minutes: row.productionMinutes,
    unit: meters ? 'meters' : 'pieces',
    produced: meters ? Math.round(produced) : produced,
    total: total != null && meters ? Math.round(total) : total,
    sizes,
  };
}
