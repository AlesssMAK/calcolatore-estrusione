// When the line stands still between the start of the work left and the end
// of the queue: not producing and not in a pause between orders / sizes (those
// are part of the process) — nights, weekends, warm-up / shutdown.

import type { ScheduleResult, ScheduledOrder } from '../types';

export interface Span {
  start: Date;
  end: Date;
}

/** A gap under this (minutes) is rounding, not a stop. */
const MIN_STOP = 1;

/** The gaps in `from`–`to` the `busy` spans (in any order, overlapping or
 *  not) leave: when the line stops, and when it starts again. */
export function lineStops(busy: Span[], from: Date, to: Date): Span[] {
  const list = busy
    .filter(b => b.end.getTime() > b.start.getTime())
    .sort((a, b) => a.start.getTime() - b.start.getTime());
  const out: Span[] = [];
  const end = to.getTime();
  let cursor = from.getTime();
  for (const b of list) {
    if (cursor >= end) break;
    const s = Math.min(b.start.getTime(), end);
    if (s - cursor >= MIN_STOP * 60_000) {
      out.push({ start: new Date(cursor), end: new Date(s) });
    }
    cursor = Math.max(cursor, b.end.getTime());
  }
  return out;
}

const span = (a: Date | string, b: Date | string): Span => ({
  start: new Date(a),
  end: new Date(b),
});

/** What the orders kept the line busy with, as their result tells it: their
 *  windows (or start–end, made in one go) and the pauses after them / between
 *  their sizes. (A pause on working time over a night hides it: the result
 *  doesn't say where in it the line stood.) */
export function busyOf(rows: ScheduledOrder[]): Span[] {
  return rows.flatMap(r => [
    ...(r.segments?.length
      ? r.segments.map(s => span(s.start, s.end))
      : [span(r.start, r.end)]),
    ...(r.gapStart && r.gapEnd ? [span(r.gapStart, r.gapEnd)] : []),
    ...(r.sizeDetails ?? []).flatMap(sd =>
      sd.gapStart && sd.gapEnd ? [span(sd.gapStart, sd.gapEnd)] : []
    ),
  ]);
}

/** The result's stops — told by the schedule, or (a result from before it did,
 *  a calc all done) read off its orders. */
export function resultStops(
  r: Pick<ScheduleResult, 'rows' | 'startAt' | 'endAt' | 'stops'>
): Span[] {
  return (
    r.stops ?? lineStops(busyOf(r.rows), new Date(r.startAt), new Date(r.endAt))
  );
}
