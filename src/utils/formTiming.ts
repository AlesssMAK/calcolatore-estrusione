import type {
  CalculatorMode,
  OrderSize,
  ScheduleResult,
  ScheduledOrder,
} from '../types';
import { calculateTotalProfiles } from './calculator';
import { sizeSplit, type SizePart } from './splitParts';

/** The computed row of a form order (matched by id — the form may have been
 *  edited since, so positions can't be trusted). */
export function rowForOrder(
  result: ScheduleResult | null,
  orderId: string | undefined,
): ScheduledOrder | undefined {
  if (!result || !orderId) return undefined;
  return result.rows.find((r) => r.order.id === orderId);
}

/** Where a form size is in its order's computed row: by its stable uid, else
 * by position when the length still agrees (-1: added or changed since). */
function calcSizeIdx(
  row: ScheduledOrder,
  size: Pick<OrderSize, 'uid' | 'length'>,
  sizeIdx: number,
): number {
  const sizes = row.order.sizes ?? [];
  let j = size.uid ? sizes.findIndex((s) => s?.uid === size.uid) : -1;
  if (j < 0 && sizes[sizeIdx]?.length === size.length) j = sizeIdx;
  return j >= 0 && Number(sizes[j]?.length) === Number(size.length) ? j : -1;
}

// The moment a result was first shown — its "now": what is on the line, what
// is still to start. The screen follows a result until it's computed again
// (a later look at it keeps to the same moment).
const shownAt = new WeakMap<ScheduleResult, number>();
export function resultNow(result: ScheduleResult): number {
  let at = shownAt.get(result);
  if (at === undefined) {
    at = Date.now();
    shownAt.set(result, at);
  }
  return at;
}

/** When what's left of an order is made from: its first size still to make
 *  (with several), else its own start. */
export function orderStart(row: ScheduledOrder): Date {
  const left = (row.sizeDetails ?? []).filter((sd) => sd.remainingMinutes >= 0.5);
  if (left.length === 0) return row.start;
  return new Date(Math.min(...left.map((sd) => sd.start.getTime())));
}

/** Some of it already made (it starts again, not for the first time). */
export const orderBegun = (row: ScheduledOrder): boolean =>
  (row.producedLengthM ?? 0) > 0 ||
  (row.producedSheets ?? 0) > 0 ||
  (row.producedProfiles ?? 0) > 0;

export interface SizeTiming {
  /** When this size is (or was) started. */
  start: Date;
  /** Some of it already made. */
  begun: boolean;
  /** When this size is finished. */
  end: Date;
  /** Production time of one sheet / profile, minutes (unknown → undefined). */
  perItemMin?: number;
}

/** When a form size ends, from its order's computed row. The size is matched
 *  by its stable uid, else by position when the length still agrees — a size
 *  added or changed since the last "Calcola" has no timing. Undefined too once
 *  the size is done. */
export function sizeTiming(
  row: ScheduledOrder | undefined,
  size: Pick<OrderSize, 'uid' | 'length'> | undefined,
  sizeIdx: number,
): SizeTiming | undefined {
  if (!row || !size) return undefined;
  const j = calcSizeIdx(row, size, sizeIdx);
  if (j < 0) return undefined;

  const sd = row.sizeDetails?.[j];
  if (sd) {
    if (sd.remainingMinutes < 0.5) return undefined;
    return {
      start: sd.start,
      begun: (sd.producedSheetsAtSize ?? 0) > 0 || (sd.producedProfiles ?? 0) > 0,
      end: sd.end,
      perItemMin: sd.sheets > 0 ? sd.productionMinutes / sd.sheets : undefined,
    };
  }
  // Single size without a breakdown: the order's own span.
  if (row.remainingMinutes < 0.5) return undefined;
  const items = calculateTotalProfiles(row.order);
  return {
    start: row.start,
    begun: orderBegun(row),
    end: row.end,
    perItemMin: items && items > 0 ? row.productionMinutes / items : undefined,
  };
}

/** The parts a form size is made in when the schedule splits it (a weekend, a
 *  night off…) — none once its count or length changed since «Calcola». */
export function sizeSplitFor(
  row: ScheduledOrder | undefined,
  size: Pick<OrderSize, 'uid' | 'length' | 'sheets'> | undefined,
  sizeIdx: number,
  mode: CalculatorMode,
): SizePart[] | null {
  if (!row || !size || row.order.useTotalLength) return null;
  const j = calcSizeIdx(row, size, sizeIdx);
  if (j < 0 || Number(row.order.sizes?.[j]?.sheets) !== Number(size.sheets)) {
    return null;
  }
  return sizeSplit(row, row.sizeDetails && row.sizeDetails.length > 1 ? j : null, mode);
}

/** The same for an order by total meters, while its meters are the ones
 *  calculated. */
export function totalSplitFor(
  row: ScheduledOrder | undefined,
  totalLengthM: number | undefined,
  mode: CalculatorMode,
): SizePart[] | null {
  if (!row?.order.useTotalLength) return null;
  if (Number(row.order.totalLengthM) !== Number(totalLengthM)) return null;
  return sizeSplit(row, null, mode);
}
