// When the line stands still between the start of the work left and the end
// of the queue: not producing and not in a pause between orders / sizes (those
// are part of the process) — nights, weekends, warm-up / shutdown.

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
