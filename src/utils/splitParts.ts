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

/** A size's work across a stop under this (minutes) is rounding, not a part. */
const SLIVER_MIN = 1;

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
 * The parts one size of a multi-size order is made in itself — a stop falls
 * inside it (its share of the order's parts). Null: made in one go.
 */
export function sizeParts(
  row: ScheduledOrder,
  sizeIdx: number,
  mode: CalculatorMode
): SplitPart[] | null {
  const segs = row.segments;
  if (!multiSize(row) || !segs || segs.length < 2) return null;
  const sd = row.sizeDetails![sizeIdx];
  if (!sd || sd.remainingMinutes < 0.5) return null;
  // Its windows in the parts (under a minute — rounding — is none).
  const shares = sizeShares(row, sd).map(m => (m >= SLIVER_MIN ? m : 0));
  const sum = shares.reduce((a, b) => a + b, 0);
  const pieces = spread(sizeLeft(sd, mode), shares);
  const leftM =
    sd.productionMinutes > 0
      ? (sd.metersM * sd.remainingMinutes) / sd.productionMinutes
      : 0;
  const own = segs.flatMap((seg, k) =>
    shares[k] > 0
      ? [
          {
            start: new Date(Math.max(ms(seg.start), ms(sd.start))),
            end: new Date(Math.min(ms(seg.end), ms(sd.end))),
            minutes: shares[k],
            metersM: (leftM * shares[k]) / sum,
            pieces: pieces[k],
          },
        ]
      : []
  );
  if (own.length < 2) return null;
  return own.map((p, k) => ({
    ...p,
    leftM: own.slice(k).reduce((a, r) => a + r.metersM, 0),
    leftPieces: own.slice(k).reduce((a, r) => a + r.pieces, 0),
  }));
}

/**
 * A multi-size order stopping between two of its sizes (not inside one): by
 * the size it stops after, when it stops and starts again. A stop after a
 * size with its own pause is that pause's.
 */
export function stopsBetweenSizes(
  row: ScheduledOrder
): Map<number, { start: Date; end: Date }> {
  const out = new Map<number, { start: Date; end: Date }>();
  const segs = row.segments;
  if (!multiSize(row) || !segs || segs.length < 2) return out;
  const live = row.sizeDetails!
    .map((sd, sizeIdx) => ({ sd, sizeIdx }))
    .filter(({ sd }) => sd.remainingMinutes >= 0.5);
  const sliver = SLIVER_MIN * 60_000;
  for (let k = 0; k < segs.length - 1; k++) {
    const start = segs[k].end;
    const end = segs[k + 1].start;
    // Inside a size (some of it on both sides): told in its card.
    if (
      live.some(
        ({ sd }) =>
          ms(sd.start) <= ms(start) - sliver && ms(sd.end) >= ms(end) + sliver
      )
    ) {
      continue;
    }
    // The size ending there (or a sliver past it).
    const before = live.find(
      ({ sd }) =>
        ms(sd.start) < ms(start) &&
        ms(sd.end) > ms(start) - sliver &&
        ms(sd.end) < ms(end) + sliver
    );
    if (!before) continue;
    if ((before.sd.gapAfterMin ?? 0) > 0 || before.sd.gapPassed) continue;
    out.set(before.sizeIdx, { start, end });
  }
  return out;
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
  if (sizeIdx !== null && multiSize(row)) {
    return (
      sizeParts(row, sizeIdx, mode)?.map(p => ({
        start: p.start,
        end: p.end,
        metersM: p.metersM,
        pieces: p.pieces,
      })) ?? null
    );
  }
  const parts = splitParts(row, mode);
  return (
    parts?.map(p => ({
      start: p.start,
      end: p.end,
      metersM: p.metersM,
      pieces: p.pieces,
    })) ?? null
  );
}
