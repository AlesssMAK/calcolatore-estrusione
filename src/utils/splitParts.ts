// An order the schedule splits — over a weekend, a night off, a stop between
// its sizes, other orders made in between — runs in parts (its result
// `segments`). What each part makes, what's still to make as it starts.

import type {
  CalculatorMode,
  ScheduledOrder,
  ScheduledSizeDetail,
} from '../types';
import { calculateTotalProfiles } from './calculator';

/** What one of the order's sizes makes in a part. */
export interface PartSize {
  sizeIdx: number;
  pieces: number;
  length: number;
}

export interface SplitPart {
  start: Date;
  end: Date;
  minutes: number;
  /** Meters made in it. */
  metersM: number;
  /** Sheets / profiles made in it (unknown: an order by total meters). */
  pieces?: number;
  /** An order of several sizes: what of each it makes. */
  sizes?: PartSize[];
  /** Still to make as it starts: it and the parts after it. */
  leftM: number;
  leftPieces?: number;
}

/** A piece of a part: the share of a size (or of the order) in it. */
export interface SizePart {
  start: Date;
  end: Date;
  metersM: number;
  pieces?: number;
}

const ms = (d: Date) => d.getTime();

/** Minutes of [a0, a1] inside [b0, b1]. */
const overlapMin = (a0: Date, a1: Date, b0: Date, b1: Date) =>
  Math.max(0, Math.min(ms(a1), ms(b1)) - Math.max(ms(a0), ms(b0))) / 60_000;

/** `total` whole pieces spread in proportion to `shares`, adding up to it. */
export function spread(total: number, shares: number[]): number[] {
  const sum = shares.reduce((a, b) => a + b, 0);
  if (sum <= 0) return shares.map(() => 0);
  let cum = 0;
  let given = 0;
  return shares.map(s => {
    cum += s;
    const upTo = Math.round((total * cum) / sum);
    const n = upTo - given;
    given = upTo;
    return n;
  });
}

/** A size's pieces still to make. */
function sizeLeft(sd: ScheduledSizeDetail, mode: CalculatorMode): number {
  const left =
    mode === 'profiles' ? sd.remainingProfiles : sd.remainingSheetsAtSize;
  if (left !== undefined) return left;
  return sd.productionMinutes > 0
    ? Math.round((sd.sheets * sd.remainingMinutes) / sd.productionMinutes)
    : 0;
}

/** The order's pieces still to make (unknown: by total meters). */
function orderLeft(
  row: ScheduledOrder,
  mode: CalculatorMode
): number | undefined {
  const total = calculateTotalProfiles(row.order);
  if (total === undefined) return undefined;
  const left = mode === 'profiles' ? row.remainingProfiles : row.remainingSheets;
  if (left !== undefined) return left;
  return row.productionMinutes > 0
    ? Math.round((total * row.remainingMinutes) / row.productionMinutes)
    : 0;
}

const multiSize = (row: ScheduledOrder) =>
  !!row.sizeDetails && row.sizeDetails.length > 1;

/** Each size's windows inside the parts: its minutes in each. */
const sizeShares = (row: ScheduledOrder, sd: ScheduledSizeDetail) =>
  row.segments!.map(s => overlapMin(s.start, s.end, sd.start, sd.end));

/** The parts of a split order (null: made in one go). */
export function splitParts(
  row: ScheduledOrder,
  mode: CalculatorMode
): SplitPart[] | null {
  const segs = row.segments;
  if (!segs || segs.length < 2) return null;
  let pieces: (number | undefined)[] = segs.map(() => undefined);
  let sizes: PartSize[][] | undefined;
  if (multiSize(row)) {
    // Each size's pieces over the parts it runs in.
    const bySeg: PartSize[][] = segs.map(() => []);
    const counts = segs.map(() => 0);
    row.sizeDetails!.forEach((sd, sizeIdx) => {
      if (sd.remainingMinutes < 0.5) return;
      spread(sizeLeft(sd, mode), sizeShares(row, sd)).forEach((n, k) => {
        if (n <= 0) return;
        bySeg[k].push({ sizeIdx, pieces: n, length: sd.length });
        counts[k] += n;
      });
    });
    sizes = bySeg;
    pieces = counts;
  } else {
    const left = orderLeft(row, mode);
    if (left !== undefined) {
      pieces = spread(
        left,
        segs.map(s => s.minutes)
      );
    }
  }
  return segs.map((s, k) => {
    const rest = segs.slice(k);
    const restPieces = pieces.slice(k);
    return {
      start: s.start,
      end: s.end,
      minutes: s.minutes,
      metersM: s.metersM,
      pieces: pieces[k],
      sizes: sizes?.[k],
      leftM: rest.reduce((a, r) => a + r.metersM, 0),
      leftPieces:
        pieces[k] === undefined
          ? undefined
          : restPieces.reduce<number>((a, n) => a + (n ?? 0), 0),
    };
  });
}

/**
 * The parts one size of the order is made in (`sizeIdx` null: an order of one
 * size / by total meters — the order's own parts). Null when made in one go.
 */
export function sizeSplit(
  row: ScheduledOrder,
  sizeIdx: number | null,
  mode: CalculatorMode
): SizePart[] | null {
  const parts = splitParts(row, mode);
  if (!parts) return null;
  if (sizeIdx === null || !multiSize(row)) {
    return parts.map(p => ({
      start: p.start,
      end: p.end,
      metersM: p.metersM,
      pieces: p.pieces,
    }));
  }
  const sd = row.sizeDetails![sizeIdx];
  if (!sd) return null;
  const own = parts.flatMap((p, k) => {
    const mine = p.sizes?.find(s => s.sizeIdx === sizeIdx);
    if (!mine) return [];
    const seg = row.segments![k];
    const start = new Date(Math.max(ms(seg.start), ms(sd.start)));
    const end = new Date(Math.min(ms(seg.end), ms(sd.end)));
    const share =
      seg.minutes > 0 ? (ms(end) - ms(start)) / 60_000 / seg.minutes : 0;
    return [{ start, end, metersM: seg.metersM * share, pieces: mine.pieces }];
  });
  return own.length > 1 ? own : null;
}
