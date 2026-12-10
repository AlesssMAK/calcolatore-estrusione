import type {
  CalculatorMode,
  GlobalSettings,
  Order,
  OrderProgress,
  ProducedEntry,
  ScheduleProgress,
  ScheduleResult,
  ScheduleSnapshot,
  ScheduledOrder,
  ScheduledSizeDetail,
  Segment,
  WeekendDay,
  WeekendWork,
  WeekSchedule,
} from '../types';

import { differsFromNatural, resolveSequence, type SeqStep } from './queue';
import { blockIndexes, isGapEnabled } from './blocks';
import { lineStops } from './lineStops';
import { palletPlan, palletsReached, sheetsOnPallets } from './palletPlan';

export function sumEntries(entries: ProducedEntry[] | undefined): number {
  if (!entries) return 0;
  return entries.reduce((sum, e) => sum + (e?.value ?? 0), 0);
}

// Per-size sum, honoring entry.sizeIndex when present. For legacy entries
// without sizeIndex, falls back to array index (entry[i] belongs to size i).
// Always returns a non-negative number.
function sumEntriesForSize(
  entries: ProducedEntry[] | undefined,
  sizeIdx: number,
): number {
  if (!entries) return 0;
  let total = 0;
  for (let i = 0; i < entries.length; i++) {
    const e = entries[i];
    if (!e) continue;
    const tag = e.sizeIndex ?? i;
    if (tag === sizeIdx) total += e.value ?? 0;
  }
  return total;
}

// First non-zero value for a size. Used for rate-style fields
// (sheetsPerPallet) where duplicating across rows shouldn't accumulate —
// the user enters the rate once, additional rows usually leave it blank
// (or repeat the same value). Falls back to array index for legacy entries.
function firstNonZeroForSize(
  entries: ProducedEntry[] | undefined,
  sizeIdx: number,
): number {
  if (!entries) return 0;
  for (let i = 0; i < entries.length; i++) {
    const e = entries[i];
    if (!e) continue;
    const tag = e.sizeIndex ?? i;
    if (tag === sizeIdx && (e.value ?? 0) > 0) return e.value!;
  }
  return 0;
}

// Resolve per-batch rate values (perPackage / perPallet) with inheritance.
// Each empty slot inherits from the previous filled one in this order, with a
// cross-order seed (lastValue) used for the first slot. Returns the effective
// values aligned to `count` batches plus the new "last" value to carry to the
// next order.
function resolvePerBatchRates(
  entries: ProducedEntry[] | undefined,
  count: number,
  lastValue: number | undefined,
): { values: (number | undefined)[]; finalLast: number | undefined } {
  const values: (number | undefined)[] = [];
  let prev = lastValue;
  for (let i = 0; i < count; i++) {
    const own = entries?.[i]?.value;
    const eff = own && own > 0 ? own : prev;
    values[i] = eff;
    if (eff && eff > 0) prev = eff;
  }
  return { values, finalLast: prev };
}

// Sum (count_i × length_mm_i / 1000) over paired entries. Used in
// useTotalLength mode where each produced batch may have its own length.
function sumProducedLengthM(
  counts: ProducedEntry[] | undefined,
  lengths: ProducedEntry[] | undefined,
): number {
  if (!counts || !lengths) return 0;
  let total = 0;
  for (let i = 0; i < counts.length; i++) {
    const c = counts[i]?.value ?? 0;
    const l = lengths[i]?.value ?? 0;
    total += (c * l) / 1000;
  }
  return total;
}

// Σ (produced-for-size_i × sizes[i].length / 1000). Honors entry.sizeIndex
// when present (multiple partial-production entries per size). Used in
// sizes mode.
function sumProducedSizedLengthM(
  produced: ProducedEntry[] | undefined,
  order: Order,
): number {
  if (!produced || !order.sizes || order.sizes.length === 0) return 0;
  let total = 0;
  for (let i = 0; i < order.sizes.length; i++) {
    const c = sumEntriesForSize(produced, i);
    const l = order.sizes[i]?.length ?? 0;
    total += (c * l) / 1000;
  }
  return total;
}

export function calculateTotalProfiles(order: Order): number | undefined {
  if (order.useTotalLength) return undefined;
  if (order.sizes && order.sizes.length > 0) {
    return order.sizes.reduce((sum, s) => sum + (s.sheets ?? 0), 0);
  }
  if (order.sheets !== undefined) return order.sheets;
  return undefined;
}

export function calculateOrderLengthM(order: Order): number {
  if (order.useTotalLength) {
    if (order.totalLengthM === undefined || order.totalLengthM <= 0) {
      throw new Error('totalLengthM required when useTotalLength is true');
    }
    return order.totalLengthM;
  }
  if (order.sizes && order.sizes.length > 0) {
    return order.sizes.reduce(
      (sum, s) => sum + ((s.sheets ?? 0) * (s.length ?? 0)) / 1000,
      0,
    );
  }
  if (order.sheets !== undefined && order.sheetLengthMm !== undefined) {
    return (order.sheets * order.sheetLengthMm) / 1000;
  }
  throw new Error('order needs sizes[], totalLengthM, or sheets+sheetLengthMm');
}

/** An order's sizes as entered (count × length, and the meters they make) —
 *  what a completed row, which no longer carries its per-size schedule, still
 *  shows. Empty for total-meters orders. */
export function orderSizeList(
  order: Order,
): { sheets: number; length: number; metersM: number }[] {
  if (order.useTotalLength) return [];
  return (order.sizes ?? [])
    .filter((s) => (s.sheets ?? 0) > 0 && (s.length ?? 0) > 0)
    .map((s) => ({
      sheets: s.sheets!,
      length: s.length!,
      metersM: (s.sheets! * s.length!) / 1000,
    }));
}

export function calculateProductionMinutes(
  order: Order,
  speedMPerMin: number,
): number {
  if (speedMPerMin <= 0) {
    throw new Error('speed must be > 0');
  }
  const cavity = order.cavity && order.cavity > 0 ? order.cavity : 1;
  return calculateOrderLengthM(order) / (speedMPerMin * cavity);
}

export function calculatePackages(
  count: number,
  perPackage: number | undefined,
): number | undefined {
  if (!perPackage || perPackage <= 0) return undefined;
  return Math.ceil(count / perPackage);
}

// Production line operates Mon 06:00 → Sat 06:00 in local time; the weekend
// (Sat 06:00 ↔ Mon 06:00) is skipped unless the operator enables a weekend
// shift (see WeekendWork), which opens a working window on Sat and/or Sun.
const WORKDAY_START_HOUR = 6;
const MIN_PER_DAY = 1440;

// Clamp to [0,24] and snap to a 30-min slot (the picker's granularity).
const clampHalf = (h: number) =>
  Math.min(24, Math.max(0, Math.round(h * 2) / 2));

/** Minutes-from-midnight of a Date (fractional for seconds/ms). */
function minuteOfDay(d: Date): number {
  return (
    d.getHours() * 60 +
    d.getMinutes() +
    d.getSeconds() / 60 +
    d.getMilliseconds() / 60_000
  );
}

/** A Date on the same calendar day as `day`, `minute` minutes past midnight
 *  (minute may be 1440 → next midnight). */
function atMinute(day: Date, minute: number): Date {
  const d = new Date(day);
  d.setHours(0, 0, 0, 0);
  d.setMinutes(minute);
  return d;
}

function mergeIntervals(iv: Array<[number, number]>): Array<[number, number]> {
  const sorted = iv.filter(([s, e]) => e > s).sort((a, b) => a[0] - b[0]);
  const out: Array<[number, number]> = [];
  for (const [s, e] of sorted) {
    const last = out[out.length - 1];
    if (last && s <= last[1]) last[1] = Math.max(last[1], e);
    else out.push([s, e]);
  }
  return out;
}

/** The working window of one weekend day, in minute-intervals. */
function weekendDayIntervals(day: WeekendDay | undefined): Array<[number, number]> {
  if (!day?.enabled) return [];
  if (day.full24) return [[0, MIN_PER_DAY]];
  const s = clampHalf(day.start) * 60;
  const e = clampHalf(day.end) * 60;
  return e > s ? [[s, e]] : [];
}

/** Machine working-time config: either a full 7-day schedule (company, source
 *  of truth) or the Mon–Fri default plus an optional weekend shift. */
interface Work {
  weekend?: WeekendWork;
  schedule?: WeekSchedule | null;
  /** "Senza limiti orari": every day is 00:00–24:00, overriding both the
   *  company schedule and the local weekend → continuous, no buffers/splits. */
  allDay?: boolean;
  /** ▶ «Avvia adesso»: the line was producing from this moment, already warm,
   *  whatever the schedule said — see lineOnBlock. */
  lineOn?: Date;
}

/** A valid moment from an ISO string, else undefined. */
function dateOf(iso: string | undefined): Date | undefined {
  if (!iso) return undefined;
  const d = new Date(iso);
  return Number.isNaN(d.getTime()) ? undefined : d;
}
// getDay() (0=Sun … 6=Sat) → schedule key.
const DOW_TO_KEY = ['sun', 'mon', 'tue', 'wed', 'thu', 'fri', 'sat'] as const;

/** Working minute-intervals [start,end) within a given weekday. A company
 *  7-day schedule (when present) drives every day; otherwise the Mon 06:00 →
 *  Sat 06:00 block plus any enabled weekend window. */
function workingIntervals(dow: number, work?: Work): Array<[number, number]> {
  if (work?.allDay) return [[0, MIN_PER_DAY]];
  if (work?.schedule) {
    // The company 7-day schedule drives the weekdays, but an enabled local
    // weekend shift is a per-user override of its Sat/Sun windows (e.g. "we're
    // also running this weekend"). Weekdays stay from the company schedule.
    const weekend = work.weekend;
    if (weekend?.enabled) {
      if (dow === 6) return mergeIntervals(weekendDayIntervals(weekend.sat));
      if (dow === 0) return mergeIntervals(weekendDayIntervals(weekend.sun));
    }
    return mergeIntervals(weekendDayIntervals(work.schedule[DOW_TO_KEY[dow]]));
  }
  const weekend = work?.weekend;
  const wk = WORKDAY_START_HOUR * 60; // 360
  const iv: Array<[number, number]> = [];
  if (dow === 1) {
    // Monday normally cold-starts at 06:00 after the weekend stop. But when the
    // weekend runs through to Sunday 24:00 the line never stopped, so Monday
    // opens at 00:00 (no phantom Mon 00:00–06:00 gap → truly continuous).
    const sun = weekend?.enabled ? weekendDayIntervals(weekend.sun) : [];
    const sunToMidnight = sun.length > 0 && sun[sun.length - 1][1] === MIN_PER_DAY;
    iv.push([sunToMidnight ? 0 : wk, MIN_PER_DAY]);
  } else if (dow >= 2 && dow <= 5) iv.push([0, MIN_PER_DAY]); // Tue–Fri
  else if (dow === 6) iv.push([0, wk]); // Sat 00:00 → 06:00 (weekday tail)

  if (weekend?.enabled) {
    if (dow === 6) iv.push(...weekendDayIntervals(weekend.sat));
    if (dow === 0) iv.push(...weekendDayIntervals(weekend.sun));
  }
  return mergeIntervals(iv);
}

/** The first (raw) working instant at or after `d` — ignores buffers. */
function rawNextWorkingInstant(d: Date, work?: Work): Date {
  let cursor = new Date(d);
  for (let guard = 0; guard < 21; guard++) {
    const mod = minuteOfDay(cursor);
    for (const [s, e] of workingIntervals(cursor.getDay(), work)) {
      if (mod < e) return mod >= s ? cursor : atMinute(cursor, s);
    }
    cursor = new Date(cursor);
    cursor.setDate(cursor.getDate() + 1);
    cursor.setHours(0, 0, 0, 0);
  }
  return cursor;
}

/** The last (raw) working instant at or before `d` — ignores buffers. Returns
 *  `d` itself when it falls inside a working interval; otherwise the close of
 *  the most recent working interval before it (e.g. a Sunday resolves back to
 *  the previous Saturday's close). Used to time already-finished work at the
 *  last working moment instead of jumping it to the next open window. */
function lastWorkingInstant(d: Date, work?: Work): Date {
  let cursor = new Date(d);
  for (let guard = 0; guard < 21; guard++) {
    const mod = minuteOfDay(cursor);
    const ivs = workingIntervals(cursor.getDay(), work);
    for (let i = ivs.length - 1; i >= 0; i--) {
      const [s, e] = ivs[i];
      if (mod >= s) return mod < e ? cursor : atMinute(cursor, e);
    }
    cursor = new Date(cursor);
    cursor.setDate(cursor.getDate() - 1);
    cursor.setHours(23, 59, 59, 999);
  }
  return cursor;
}

/** The instant reached after `minutes` of production from `from`, walking an
 *  order's real productive windows (its result `segments`) — so stops (weekends,
 *  company hours, buffers) are skipped exactly as the schedule did, whatever it
 *  was (incl. 24/7). No windows → the run was one uninterrupted window → plain
 *  wall-clock. Past the last window it clamps to that window's end. */
export function advanceAlongWindows(
  from: Date,
  minutes: number,
  windows?: ReadonlyArray<{ start: Date; end: Date }>,
): Date {
  if (!windows || windows.length === 0) {
    return new Date(from.getTime() + Math.max(0, minutes) * 60_000);
  }
  let remaining = Math.max(0, minutes);
  let last = from;
  for (const w of windows) {
    if (w.end.getTime() <= from.getTime()) continue;
    const s = Math.max(w.start.getTime(), from.getTime());
    const avail = (w.end.getTime() - s) / 60_000;
    if (remaining <= avail) return new Date(s + remaining * 60_000);
    remaining -= avail;
    last = w.end;
  }
  return new Date(last);
}

function addWorkingMinutes(
  start: Date,
  minutes: number,
  work?: Work,
): Date {
  if (minutes <= 0) return new Date(start);
  let cursor = rawNextWorkingInstant(start, work);
  let remaining = minutes;
  for (let guard = 0; guard < 100_000 && remaining > 0; guard++) {
    const mod = minuteOfDay(cursor);
    let consumed = false;
    for (const [s, e] of workingIntervals(cursor.getDay(), work)) {
      if (mod >= e) continue;
      const from = mod >= s ? cursor : atMinute(cursor, s);
      const avail = e - Math.max(mod, s);
      if (remaining <= avail) {
        return new Date(from.getTime() + remaining * 60_000);
      }
      remaining -= avail;
      cursor = atMinute(cursor, e);
      consumed = true;
      break;
    }
    if (!consumed) {
      cursor = new Date(cursor);
      cursor.setDate(cursor.getDate() + 1);
      cursor.setHours(0, 0, 0, 0);
    }
  }
  return cursor;
}

// ── Working blocks & productive windows (buffers) ──────────────────────────
//
// A "block" is a maximal continuous run of working time (working intervals with
// no gap between them). Warm-up is spent at the start of every block and a
// shutdown margin is reserved at its end, so the productive window of a block is
// [blockStart + warmup, blockEnd − shutdown]. Orders are split (in the results)
// at block boundaries. A fully continuous schedule (no gaps at all) has no
// restarts → no buffers and no split.

/** Warm-up (start-of-block) and shutdown (end-of-block) buffers, in minutes. */
interface Buffers {
  warmup: number;
  shutdown: number;
}

/** End of the continuous working run that starts at working instant `start`. */
function blockEndFrom(start: Date, work?: Work): Date {
  let cursor = new Date(start);
  for (let guard = 0; guard < 30; guard++) {
    const mod = minuteOfDay(cursor);
    const iv = workingIntervals(cursor.getDay(), work).find(
      ([s, e]) => mod >= s && mod < e,
    );
    if (!iv) return cursor; // safety — cursor should be inside an interval
    const e = iv[1];
    if (e < MIN_PER_DAY) return atMinute(cursor, e); // gap follows same day
    // interval runs to midnight — continue only if the next day opens at 00:00
    const nd = new Date(cursor);
    nd.setDate(nd.getDate() + 1);
    nd.setHours(0, 0, 0, 0);
    const ndIvs = workingIntervals(nd.getDay(), work);
    if (ndIvs.length && ndIvs[0][0] === 0) {
      cursor = nd;
      continue;
    }
    return atMinute(cursor, MIN_PER_DAY);
  }
  return cursor;
}

/** True when every weekday is a single 00:00–24:00 interval — the line never
 *  stops, so buffers (and splitting) don't apply. */
export function isContinuous(work?: Work): boolean {
  for (let dow = 0; dow < 7; dow++) {
    const ivs = workingIntervals(dow, work);
    if (ivs.length !== 1 || ivs[0][0] !== 0 || ivs[0][1] !== MIN_PER_DAY)
      return false;
  }
  return true;
}

/** Start of the continuous working run that contains working instant `d`
 *  (walks back across contiguous days so the warm-up lands at the true block
 *  start even when the schedule begins mid-block). */
function blockStartFrom(d: Date, work?: Work): Date {
  let cursor = new Date(d);
  for (let guard = 0; guard < 30; guard++) {
    const mod = minuteOfDay(cursor);
    const iv = workingIntervals(cursor.getDay(), work).find(
      ([s, e]) => mod >= s && mod < e,
    );
    if (!iv) return cursor;
    const s = iv[0];
    if (s > 0) return atMinute(cursor, s); // block starts this day
    // opens at 00:00 — extend back only if the previous day runs to midnight
    const pd = new Date(cursor);
    pd.setDate(pd.getDate() - 1);
    pd.setHours(0, 0, 0, 0);
    const pdIvs = workingIntervals(pd.getDay(), work);
    const last = pdIvs[pdIvs.length - 1];
    if (last && last[1] === MIN_PER_DAY) {
      cursor = atMinute(pd, Math.max(last[0], MIN_PER_DAY - 1));
      continue;
    }
    return atMinute(cursor, 0);
  }
  return cursor;
}

type WorkSnapshot = Pick<
  ScheduleSnapshot,
  'weekend' | 'schedule' | 'noLimits' | 'lineOnAt'
> &
  Partial<Pick<ScheduleSnapshot, 'warmupMinutes' | 'shutdownMinutes'>>;

/** The working-time config of a schedule snapshot (as progressAsOf reads it). */
function workOf(s: WorkSnapshot): Work {
  return {
    weekend: s.weekend,
    schedule: s.schedule,
    allDay: !!s.noLimits,
    lineOn: dateOf(s.lineOnAt),
  };
}

/** Its warm-up / shutdown buffers. */
function bufOf(s: WorkSnapshot): Buffers {
  return {
    warmup: Math.max(0, s.warmupMinutes ?? 0),
    shutdown: Math.max(0, s.shutdownMinutes ?? 0),
  };
}

/** True when the line is working at `at` (inside a working interval; warm-up /
 *  shutdown time counts as working) — or turned on early (▶ «Avvia adesso»)
 *  and running on into the next block. */
export function isWorkingAt(at: Date, s: WorkSnapshot): boolean {
  const work = workOf(s);
  if (rawNextWorkingInstant(at, work).getTime() === at.getTime()) return true;
  if (!work.lineOn || at.getTime() < work.lineOn.getTime()) return false;
  const block = lineOnBlock(work, bufOf(s));
  return !!block && at.getTime() < block.getTime();
}

/** When production goes on at `at` or next: `at` itself inside a productive
 *  window, else the next window's start (after a stop and its warm-up). */
export function nextProductionAt(at: Date, s: WorkSnapshot): Date {
  const work = workOf(s);
  if (isContinuous(work)) return new Date(at);
  const feed = makeWindowFeed(
    blockStartFrom(rawNextWorkingInstant(at, work), work),
    work,
    bufOf(s),
  );
  return feedStart(feed, at);
}

/** When the line next closes: the end of the working run going on at `at`, or
 *  of the next one when the line is stopped then. Null for a line that never
 *  stops (24/7). */
export function nextClosing(at: Date, s: WorkSnapshot): Date | null {
  const work = workOf(s);
  if (isContinuous(work)) return null;
  return blockEndFrom(rawNextWorkingInstant(at, work), work);
}

/** A bare production window (enriched into a full Segment later). */
interface RawSegment {
  start: Date;
  end: Date;
}

/** With the line turned on early (Work.lineOn, ▶ «Avvia adesso»): the start
 *  of the block it runs into — the first whose productive window ends after
 *  that moment. That block's window starts right then instead: no warm-up
 *  (the line is already producing), and across any stop before the block. */
function lineOnBlock(work: Work | undefined, buf: Buffers): Date | null {
  const on = work?.lineOn;
  if (!on) return null;
  let bStart = blockStartFrom(rawNextWorkingInstant(on, work), work);
  for (let guard = 0; guard < 30; guard++) {
    const bEnd = blockEndFrom(bStart, work);
    if (bEnd.getTime() - buf.shutdown * 60_000 > on.getTime()) return bStart;
    bStart = rawNextWorkingInstant(bEnd, work);
  }
  return null;
}

/** Lazily generates the productive windows (trimmed blocks) from `from`. */
function makeWindowFeed(from: Date, work: Work | undefined, buf: Buffers) {
  const wins: RawSegment[] = [];
  let genFrom = new Date(from);
  let genCount = 0;
  const onBlock = lineOnBlock(work, buf)?.getTime();
  const generateOne = (): boolean => {
    if (genCount > 6000) return false;
    genCount++;
    const bStart = rawNextWorkingInstant(genFrom, work);
    const bEnd = blockEndFrom(bStart, work);
    genFrom = bEnd; // bEnd is non-working (interval end) — next call finds the next block
    let ps = new Date(bStart.getTime() + buf.warmup * 60_000);
    const on = work?.lineOn;
    if (on && bStart.getTime() === onBlock && on.getTime() < ps.getTime()) {
      ps = new Date(on);
    }
    const pe = new Date(bEnd.getTime() - buf.shutdown * 60_000);
    if (pe.getTime() > ps.getTime()) wins.push({ start: ps, end: pe });
    return true;
  };
  const ensure = (i: number): boolean => {
    while (i >= wins.length) if (!generateOne()) return false;
    return true;
  };
  return {
    /** Index of the first window whose end is after `t` (generating as needed). */
    seek(t: Date): number {
      for (let i = 0; ; i++) {
        if (!ensure(i)) return wins.length;
        if (wins[i].end.getTime() > t.getTime()) return i;
      }
    },
    at(i: number): RawSegment | null {
      return ensure(i) ? wins[i] : null;
    },
  };
}
type WindowFeed = ReturnType<typeof makeWindowFeed>;

/** Windows in time order, back-to-back ones merged. */
function mergeAdjacent(segs: RawSegment[]): RawSegment[] {
  const out: RawSegment[] = [];
  for (const seg of segs) {
    const prev = out[out.length - 1];
    if (prev && prev.end.getTime() === seg.start.getTime()) {
      out[out.length - 1] = { start: prev.start, end: seg.end };
    } else {
      out.push({ ...seg });
    }
  }
  return out;
}

/** First productive instant at/after `cursor` on the feed. */
function feedStart(feed: WindowFeed, cursor: Date): Date {
  const w = feed.at(feed.seek(cursor));
  if (!w) return cursor;
  return cursor.getTime() > w.start.getTime() ? cursor : w.start;
}

/** Run `minutes` of production from `start`, returning the end and the working
 *  segments it occupied (one per productive window it spans). */
function runOnFeed(
  feed: WindowFeed,
  start: Date,
  minutes: number,
): { end: Date; segments: RawSegment[] } {
  if (minutes <= 0) return { end: new Date(start), segments: [] };
  const segments: RawSegment[] = [];
  let cursor = feedStart(feed, start);
  let remaining = minutes;
  for (let i = feed.seek(cursor), guard = 0; guard < 6000; guard++, i++) {
    const w = feed.at(i);
    if (!w) break;
    const from = cursor.getTime() > w.start.getTime() ? cursor : w.start;
    const avail = (w.end.getTime() - from.getTime()) / 60_000;
    if (remaining <= avail) {
      const segEnd = new Date(from.getTime() + remaining * 60_000);
      segments.push({ start: from, end: segEnd });
      return { end: segEnd, segments };
    }
    segments.push({ start: from, end: w.end });
    remaining -= avail;
    cursor = w.end;
  }
  return { end: cursor, segments };
}

/** How many *production* minutes fall between `from` and `to` — i.e. minutes
 *  inside the productive windows (blocks trimmed by warm-up/shutdown), skipping
 *  weekends/off-hours and buffer time. The inverse of running production
 *  forward: used to work out how much an order has produced by a given moment. */
export function productionMinutesBetween(
  from: Date,
  to: Date,
  work: Work | undefined,
  buf: Buffers,
): number {
  if (to.getTime() <= from.getTime()) return 0;
  // Continuous line: no gaps or buffers, production runs wall-clock.
  if (isContinuous(work)) return (to.getTime() - from.getTime()) / 60_000;
  const feed = makeWindowFeed(
    blockStartFrom(rawNextWorkingInstant(from, work), work),
    work,
    buf,
  );
  let total = 0;
  for (let i = feed.seek(from), guard = 0; guard < 6000; guard++, i++) {
    const w = feed.at(i);
    if (!w || w.start.getTime() >= to.getTime()) break;
    const lo = Math.max(w.start.getTime(), from.getTime());
    const hi = Math.min(w.end.getTime(), to.getTime());
    if (hi > lo) total += (hi - lo) / 60_000;
  }
  return total;
}

function resolveStartDate(settings: GlobalSettings, now: Date): Date {
  if (settings.startMode === 'now') {
    return now;
  }
  if (!settings.startAt) {
    throw new Error('startAt required when startMode is "manual"');
  }
  const parsed = new Date(settings.startAt);
  if (Number.isNaN(parsed.getTime())) {
    throw new Error('invalid startAt');
  }
  return parsed;
}

export { isGapEnabled };

function resolveSpeed(
  order: Order,
  fallback: number | undefined,
): number {
  const candidate =
    order.speedMPerMin && order.speedMPerMin > 0
      ? order.speedMPerMin
      : fallback;
  if (!candidate || candidate <= 0) {
    throw new Error('speedMPerMin required on the first order');
  }
  return candidate;
}

export interface ProducedProfilesResult {
  totalProfiles?: number;
  producedProfiles: number;
  producedPackages: number;
  // undefined in useTotalLength mode (totals are unknown — only meters
  // produced/remaining are well-defined).
  remainingProfiles?: number;
  remainingPackages?: number;
  fraction: number;
}

export interface ProducedSheetsResult {
  totalSheets?: number;
  producedSheets: number;
  producedPallets?: number;
  sheetsPerPallet?: number;
  remainingSheets?: number;
  remainingPallets?: number;
  fraction: number;
}

export function calculateProducedProfiles(
  order: Order,
  perPackages: (number | undefined)[],
): ProducedProfilesResult | undefined {
  const packagesEntered = sumEntries(order.producedPackages);

  // Effective produced profiles per row:
  //   sizes-mode  → aggregate entries per size (sizeIndex-aware, with
  //                 fallback to array position). Lets a single size accept
  //                 multiple partial-production entries (e.g. day-by-day).
  //   useTotalLength → flat batch indexing.
  const sizesLen = order.sizes?.length ?? 0;
  const effectiveProfiles: number[] = [];
  if (order.useTotalLength) {
    const rowsLen = Math.max(
      order.producedProfiles?.length ?? 0,
      order.producedPackages?.length ?? 0,
      perPackages.length,
    );
    for (let i = 0; i < rowsLen; i++) {
      const profI = order.producedProfiles?.[i]?.value ?? 0;
      if (profI > 0) {
        effectiveProfiles[i] = profI;
        continue;
      }
      const packI = order.producedPackages?.[i]?.value ?? 0;
      const ppI = perPackages[i];
      if (packI > 0 && ppI && ppI > 0) {
        effectiveProfiles[i] = packI * ppI;
      } else {
        effectiveProfiles[i] = 0;
      }
    }
  } else {
    for (let i = 0; i < sizesLen; i++) {
      const profI = sumEntriesForSize(order.producedProfiles, i);
      if (profI > 0) {
        effectiveProfiles[i] = profI;
        continue;
      }
      const packI = sumEntriesForSize(order.producedPackages, i);
      const ppI = perPackages[i];
      if (packI > 0 && ppI && ppI > 0) {
        effectiveProfiles[i] = packI * ppI;
      } else {
        effectiveProfiles[i] = 0;
      }
    }
  }
  const producedProfiles = effectiveProfiles.reduce((s, v) => s + v, 0);

  if (producedProfiles === 0 && packagesEntered === 0) return undefined;

  // In useTotalLength mode, total profiles count is unknown when batches have
  // different lengths; only producedLengthM is well-defined.
  const totalProfiles = order.useTotalLength
    ? undefined
    : calculateTotalProfiles(order);

  const cappedProduced =
    totalProfiles !== undefined
      ? Math.min(producedProfiles, totalProfiles)
      : producedProfiles;

  // Per-size totals/produced packages: sum ceil(sizes[i].sheets / perPackages[i]).
  let totalPackages: number | undefined;
  let producedPackagesCount = 0;
  if (!order.useTotalLength && order.sizes) {
    let totalAcc = 0;
    let totalKnown = false;
    for (let i = 0; i < order.sizes.length; i++) {
      const pp = perPackages[i];
      const sheetsI = order.sizes[i]?.sheets ?? 0;
      if (pp && pp > 0) {
        if (sheetsI > 0) {
          totalAcc += Math.ceil(sheetsI / pp);
          totalKnown = true;
        }
        producedPackagesCount += Math.ceil(effectiveProfiles[i] / pp);
      }
    }
    totalPackages = totalKnown ? totalAcc : undefined;
  } else if (order.useTotalLength) {
    // Per-batch packages — but the rate-path (packages × perPackage) is
    // mutually exclusive with the direct path: if any producedProfiles[i] > 0
    // the user is on the direct path and stale values in producedPackages
    // (left over after switching paths) must NOT be summed. In that case
    // derive packages from effective profiles instead.
    const directProfilesEntered =
      sumEntries(order.producedProfiles) > 0;
    for (
      let i = 0;
      i < Math.max(effectiveProfiles.length, order.producedPackages?.length ?? 0);
      i++
    ) {
      if (!directProfilesEntered) {
        const directPack = order.producedPackages?.[i]?.value ?? 0;
        if (directPack > 0) {
          producedPackagesCount += directPack;
          continue;
        }
      }
      const pp = perPackages[i];
      if (pp && pp > 0 && effectiveProfiles[i]) {
        producedPackagesCount += Math.ceil(effectiveProfiles[i] / pp);
      }
    }
  }

  const remainingProfiles =
    totalProfiles !== undefined
      ? Math.max(0, totalProfiles - cappedProduced)
      : undefined;
  const remainingPackages =
    totalPackages !== undefined
      ? Math.max(0, totalPackages - producedPackagesCount)
      : undefined;

  let fraction = 0;
  if (order.useTotalLength) {
    if (order.totalLengthM && order.totalLengthM > 0) {
      // Sum effective profiles × itemLength per batch — covers the
      // packages-only path (perPackage × packages) too.
      const lengths = order.producedItemLength;
      let producedLengthM = 0;
      for (let i = 0; i < effectiveProfiles.length; i++) {
        const l = lengths?.[i]?.value ?? 0;
        producedLengthM += (effectiveProfiles[i] * l) / 1000;
      }
      if (producedLengthM > 0) {
        fraction = Math.min(1, producedLengthM / order.totalLengthM);
      }
    }
  } else if (totalProfiles && totalProfiles > 0) {
    const orderLengthM = calculateOrderLengthM(order);
    const sizedEntries: ProducedEntry[] = effectiveProfiles.map((v) => ({
      value: v,
    }));
    const producedLengthM = sumProducedSizedLengthM(sizedEntries, order);
    if (producedLengthM > 0 && orderLengthM > 0) {
      fraction = Math.min(1, producedLengthM / orderLengthM);
    } else {
      fraction = cappedProduced / totalProfiles;
    }
  }

  return {
    totalProfiles,
    producedProfiles: cappedProduced,
    producedPackages: producedPackagesCount,
    remainingProfiles,
    remainingPackages,
    fraction,
  };
}

function calculateProducedSheetsBatched(
  order: Order,
  perPallets: (number | undefined)[],
): ProducedSheetsResult | undefined {
  const batchLen = Math.max(
    order.producedSheets?.length ?? 0,
    order.producedPallets?.length ?? 0,
    order.sheetsPerPallet?.length ?? 0,
    order.producedItemLength?.length ?? 0,
    perPallets.length,
  );
  if (batchLen === 0) return undefined;

  // Mutex between direct path (producedSheets) and rate path
  // (sheetsPerPallet × producedPallets): the user only fills one side. If
  // both have stale values, the direct path wins — disabled producedPallets
  // values must NOT be summed.
  const directSheetsEntered = sumEntries(order.producedSheets) > 0;

  let totalSheetsProduced = 0;
  let totalPalletsProduced = 0;
  let producedLengthM = 0;
  let anyEntered = false;

  for (let i = 0; i < batchLen; i++) {
    const directSheets = order.producedSheets?.[i]?.value ?? 0;
    const palletsI = directSheetsEntered
      ? 0
      : order.producedPallets?.[i]?.value ?? 0;
    const perPalletI = perPallets[i];
    const lengthI = order.producedItemLength?.[i]?.value ?? 0;

    let effectiveSheets = 0;
    if (directSheets > 0) {
      effectiveSheets = directSheets;
      anyEntered = true;
    } else if (palletsI > 0 && perPalletI && perPalletI > 0) {
      effectiveSheets = palletsI * perPalletI;
      anyEntered = true;
    }

    totalSheetsProduced += effectiveSheets;
    producedLengthM += (effectiveSheets * lengthI) / 1000;

    if (palletsI > 0) {
      totalPalletsProduced += palletsI;
      anyEntered = true;
    } else if (effectiveSheets > 0 && perPalletI && perPalletI > 0) {
      totalPalletsProduced += Math.ceil(effectiveSheets / perPalletI);
    }
  }

  if (!anyEntered) return undefined;

  let fraction = 0;
  if (order.totalLengthM && order.totalLengthM > 0 && producedLengthM > 0) {
    fraction = Math.min(1, producedLengthM / order.totalLengthM);
  }

  return {
    totalSheets: undefined,
    producedSheets: totalSheetsProduced,
    producedPallets: totalPalletsProduced > 0 ? totalPalletsProduced : undefined,
    // Per-batch rate is non-uniform; expose undefined to avoid misleading
    // a single scalar in the results table.
    sheetsPerPallet: undefined,
    remainingSheets: undefined,
    remainingPallets: undefined,
    fraction,
  };
}

export function calculateProducedSheets(
  order: Order,
  perBatchPerPallets?: (number | undefined)[],
): ProducedSheetsResult | undefined {
  if (order.useTotalLength && perBatchPerPallets) {
    return calculateProducedSheetsBatched(order, perBatchPerPallets);
  }
  const sheetsEntered = sumEntries(order.producedSheets);
  const palletsEntered = sumEntries(order.producedPallets);
  const perPalletSum = sumEntries(order.sheetsPerPallet);
  const sheetsPerPallet = perPalletSum > 0 ? perPalletSum : undefined;

  // In useTotalLength mode, total sheets count is unknown when batches have
  // different lengths; only producedLengthM is well-defined.
  const totalSheets = order.useTotalLength
    ? undefined
    : calculateTotalProfiles(order);
  // A one-size order: its pallets as planned (the rest spread on them, its
  // own composition) — not all `sheetsPerPallet`, the last one short.
  const size0 = !order.useTotalLength && order.sizes?.length === 1 ? order.sizes[0] : undefined;
  const plan = size0
    ? palletPlan(
        totalSheets,
        firstNonZeroForSize(order.sheetsPerPallet, 0) || sheetsPerPallet,
        size0.sheetsPerRow,
        size0.palletRows,
      )
    : null;

  let producedSheets = 0;
  if (sheetsEntered > 0) {
    producedSheets = sheetsEntered;
  } else if (palletsEntered > 0 && plan) {
    producedSheets = sheetsOnPallets(plan, palletsEntered);
  } else if (palletsEntered > 0 && sheetsPerPallet) {
    producedSheets = palletsEntered * sheetsPerPallet;
  }

  if (
    producedSheets === 0 &&
    sheetsEntered === 0 &&
    palletsEntered === 0 &&
    !sheetsPerPallet &&
    !plan
  ) {
    return undefined;
  }

  const cappedProduced =
    totalSheets !== undefined
      ? Math.min(producedSheets, totalSheets)
      : producedSheets;

  const producedPallets = plan
    ? palletsReached(plan, cappedProduced)
    : sheetsPerPallet
      ? Math.ceil(cappedProduced / sheetsPerPallet)
      : undefined;

  const remainingSheets =
    totalSheets !== undefined
      ? Math.max(0, totalSheets - cappedProduced)
      : undefined;
  const remainingPallets = plan
    ? Math.max(0, plan.length - (producedPallets ?? 0))
    : totalSheets !== undefined && sheetsPerPallet
      ? Math.max(
          0,
          Math.ceil(totalSheets / sheetsPerPallet) - (producedPallets ?? 0),
        )
      : undefined;

  let fraction = 0;
  if (order.useTotalLength) {
    if (order.totalLengthM && order.totalLengthM > 0) {
      const producedLengthM =
        sheetsEntered > 0
          ? sumProducedLengthM(order.producedSheets, order.producedItemLength)
          : 0;
      if (producedLengthM > 0) {
        fraction = Math.min(1, producedLengthM / order.totalLengthM);
      }
    }
  } else if (totalSheets && totalSheets > 0) {
    // Per-size produced length when produced array is index-aligned to sizes.
    // Pallets × per-pallet acts as a fallback per row.
    const orderLengthM = calculateOrderLengthM(order);
    let producedLengthM = 0;
    if (sheetsEntered > 0) {
      producedLengthM = sumProducedSizedLengthM(order.producedSheets, order);
    } else if (
      palletsEntered > 0 &&
      order.producedPallets &&
      order.sheetsPerPallet &&
      order.sizes
    ) {
      // Per-size: pallets sum × rate (first non-zero) — tag-aware.
      const sized: ProducedEntry[] = order.sizes.map((_, sIdx) => ({
        sizeIndex: sIdx,
        value:
          sumEntriesForSize(order.producedPallets, sIdx) *
          firstNonZeroForSize(order.sheetsPerPallet, sIdx),
      }));
      producedLengthM = sumProducedSizedLengthM(sized, order);
    }
    if (producedLengthM > 0 && orderLengthM > 0) {
      fraction = Math.min(1, producedLengthM / orderLengthM);
    } else {
      fraction = cappedProduced / totalSheets;
    }
  }

  return {
    totalSheets,
    producedSheets: cappedProduced,
    producedPallets,
    sheetsPerPallet,
    remainingSheets,
    remainingPallets,
    fraction,
  };
}

interface ScheduleOptions {
  now?: Date;
  mode?: CalculatorMode;
  /** Company 7-day schedule (from the catalog settings); overrides the
   *  Mon–Fri default when present. */
  schedule?: WeekSchedule | null;
  /** Company buffer overrides (fall back to settings, then 0). */
  warmupMinutes?: number;
  shutdownMinutes?: number;
}

/** Everything about an order except its timing — pass 1 of calculateSchedule. */
interface OrderDraft {
  base: Omit<
    ScheduledOrder,
    'start' | 'end' | 'segments' | 'sizeDetails' | 'gapAfterMin'
  >;
  /** Per-size breakdown (2+ sizes) without times. */
  sizes?: Omit<ScheduledSizeDetail, 'start' | 'end'>[];
  effectiveSpeed: number;
  /** Pieces still to make (to spread over the production windows). */
  remPieces?: number;
  /** Pause after the order in form order (0 for the last one). */
  gapNatural: number;
  /** Pause after the order wherever a custom queue puts its end. */
  gapRaw: number;
  /** A pause "until" a moment instead of minutes (null: not picked yet → no
   *  pause); undefined → a pause of minutes / none. */
  gapUntil?: Date | null;
  /** The stop after each size (not the last), by size — none when off. */
  sizePauses?: (SizePause | undefined)[];
}

/** A stop after a size: minutes of working time, or until a moment. */
interface SizePause {
  minutes: number;
  until: Date | null | undefined;
}

/** The stops after an order's sizes (on all but its last size). */
function sizePausesOf(order: Order): (SizePause | undefined)[] | undefined {
  const sizes = order.sizes;
  if (order.useTotalLength || !sizes || sizes.length < 2) return undefined;
  const out = sizes.map((s, i) =>
    s?.gapEnabled && i < sizes.length - 1
      ? { minutes: Math.max(0, s.gapAfterMin ?? 0), until: untilOf(s) }
      : undefined,
  );
  return out.some(Boolean) ? out : undefined;
}

/** The moment a pause "until" ends (null: none picked / not a date), or
 *  undefined for a pause of minutes. */
function untilOf(order: Pick<Order, 'gapUntil'>): Date | null | undefined {
  if (order.gapUntil === undefined) return undefined;
  const d = new Date(order.gapUntil);
  return order.gapUntil && !Number.isNaN(d.getTime()) ? d : null;
}

export function calculateSchedule(
  settings: GlobalSettings,
  orders: Order[],
  options: ScheduleOptions = {},
): ScheduleResult {
  if (orders.length === 0) {
    throw new Error('at least one order is required');
  }

  const now = options.now ?? new Date();
  const mode: CalculatorMode = options.mode ?? 'sheets';

  const work: Work = {
    weekend: settings.weekend,
    schedule: options.schedule ?? null,
    allDay: !!settings.noLimits,
    lineOn: dateOf(settings.lineOnAt),
  };
  const buf: Buffers = {
    warmup: Math.max(0, options.warmupMinutes ?? settings.warmupMinutes ?? 0),
    shutdown: Math.max(
      0,
      options.shutdownMinutes ?? settings.shutdownMinutes ?? 0,
    ),
  };
  // "Senza limiti orari" always counts from now (a manual start is ignored).
  // A pause running now (set by the advance) holds the rest until it ends.
  const resumeAt = settings.resumeAt ? new Date(settings.resumeAt) : null;
  // The line stopped until a moment ("Ferma fino a…"): the same, while it
  // isn't over.
  const holdUntil = settings.hold ? new Date(settings.hold.until) : null;
  const holding =
    !!holdUntil && !Number.isNaN(holdUntil.getTime()) && holdUntil.getTime() > now.getTime();
  const plannedStart = settings.noLimits ? now : resolveStartDate(settings, now);
  const rawStart = [resumeAt, holding ? holdUntil : null].reduce<Date>(
    (a, b) => (b && b.getTime() > a.getTime() ? b : a),
    plannedStart,
  );

  // A fully continuous line never stops → no warm-up/shutdown and no splitting.
  // Otherwise production runs on "productive windows" (blocks trimmed by the
  // buffers), and an order that spans several windows is split into segments.
  const continuous = isContinuous(work);
  const feed = continuous
    ? null
    : makeWindowFeed(
        blockStartFrom(rawNextWorkingInstant(rawStart, work), work),
        work,
        buf,
      );
  const startOf = (c: Date): Date =>
    continuous ? rawNextWorkingInstant(c, work) : feedStart(feed!, c);
  // What the line is busy with — production, and the pauses (on working time,
  // or until a moment): the rest of the span it stands still (`stops`).
  const busy: RawSegment[] = [];
  const run = (
    from: Date,
    minutes: number,
  ): { end: Date; segments: RawSegment[] } => {
    const r: { end: Date; segments: RawSegment[] } = continuous
      ? (() => {
          const end = addWorkingMinutes(from, minutes, work);
          return {
            end,
            segments: minutes > 0 ? [{ start: startOf(from), end }] : [],
          };
        })()
      : runOnFeed(feed!, from, minutes);
    busy.push(...r.segments);
    return r;
  };

  const startAt = startOf(rawStart);
  const drafts: OrderDraft[] = [];
  const totalPackages: number | undefined = undefined;
  let lastSpeed: number | undefined;
  let lastCavity: number | undefined;

  orders.forEach((order, idx) => {
    // Packaging rates (profili per pacco / lastre per bancale) are per order:
    // they inherit from the previous size / batch row of the SAME order only —
    // a new order never picks up the previous order's rate (a wrong value used
    // to spread across the whole queue).
    let lastPerPackage: number | undefined;
    let lastSheetsPerPallet: number | undefined;
    const speedMPerMin = resolveSpeed(order, lastSpeed);
    lastSpeed = speedMPerMin;
    // Cavity multiplier (profiles only — multi-cavity dies emit several
    // strands simultaneously, so the line completes the order N× faster).
    // Profiles-only by UI, but the math is mode-agnostic: undefined → 1,
    // so sheets orders are unaffected.
    const ownCavity =
      order.cavity && order.cavity > 0 ? order.cavity : undefined;
    const cavity = ownCavity ?? lastCavity ?? 1;
    if (ownCavity) lastCavity = ownCavity;
    const effectiveSpeed = speedMPerMin * cavity;
    const totalLengthM = calculateOrderLengthM(order);
    const productionMinutes = totalLengthM / effectiveSpeed;

    const isLast = idx === orders.length - 1;
    const gapRaw = isGapEnabled(order, settings)
      ? Math.max(0, order.gapAfterMin ?? 0)
      : 0;
    const gapNatural = isLast ? 0 : gapRaw;
    const gapUntil = isGapEnabled(order, settings) ? untilOf(order) : undefined;

    let packages: number | undefined;
    let totalProfiles: number | undefined;
    let producedProfiles: number | undefined;
    let producedPackages: number | undefined;
    let remainingProfiles: number | undefined;
    let remainingPackages: number | undefined;
    let totalSheets: number | undefined;
    let producedSheetsCount: number | undefined;
    let producedPallets: number | undefined;
    let sheetsPerPalletVal: number | undefined;
    let remainingSheets: number | undefined;
    let remainingPallets: number | undefined;
    let fraction = 0;
    const perPackagesForOrder: (number | undefined)[] = [];

    if (mode === 'profiles') {
      // Resolve per-size or per-batch profilesPerPackage with inheritance
      // within this order (lastPerPackage is per order).
      const sizes = order.sizes ?? [];
      if (order.useTotalLength) {
        const batchLen = Math.max(
          order.producedProfiles?.length ?? 0,
          order.producedPackages?.length ?? 0,
          order.profilesPerPackage?.length ?? 0,
          order.producedItemLength?.length ?? 0,
          1,
        );
        const resolved = resolvePerBatchRates(
          order.profilesPerPackage,
          batchLen,
          lastPerPackage,
        );
        for (let i = 0; i < batchLen; i++) {
          perPackagesForOrder[i] = resolved.values[i];
        }
        lastPerPackage = resolved.finalLast;
      } else {
        for (let i = 0; i < sizes.length; i++) {
          const own = sizes[i]?.profilesPerPackage;
          const eff = own && own > 0 ? own : lastPerPackage;
          perPackagesForOrder[i] = eff;
          if (eff && eff > 0) lastPerPackage = eff;
        }
      }

      totalProfiles = calculateTotalProfiles(order);

      // Total packages per row = Σ ceil(sizes[i].sheets / perPackagesForOrder[i]).
      if (!order.useTotalLength && sizes.length > 0) {
        let pkgAcc = 0;
        let pkgKnown = false;
        for (let i = 0; i < sizes.length; i++) {
          const pp = perPackagesForOrder[i];
          const sheetsI = sizes[i]?.sheets ?? 0;
          if (pp && pp > 0 && sheetsI > 0) {
            pkgAcc += Math.ceil(sheetsI / pp);
            pkgKnown = true;
          }
        }
        if (pkgKnown) packages = pkgAcc;
      }

      const produced = calculateProducedProfiles(order, perPackagesForOrder);
      if (produced) {
        totalProfiles = produced.totalProfiles ?? totalProfiles;
        producedProfiles = produced.producedProfiles;
        producedPackages = produced.producedPackages;
        remainingProfiles = produced.remainingProfiles;
        remainingPackages = produced.remainingPackages;
        fraction = produced.fraction;
      }
    } else {
      let perBatchPerPallets: (number | undefined)[] | undefined;
      if (order.useTotalLength) {
        const batchLen = Math.max(
          order.producedSheets?.length ?? 0,
          order.producedPallets?.length ?? 0,
          order.sheetsPerPallet?.length ?? 0,
          order.producedItemLength?.length ?? 0,
          1,
        );
        const resolved = resolvePerBatchRates(
          order.sheetsPerPallet,
          batchLen,
          lastSheetsPerPallet,
        );
        perBatchPerPallets = resolved.values;
        lastSheetsPerPallet = resolved.finalLast;
      }
      const produced = calculateProducedSheets(order, perBatchPerPallets);
      if (produced) {
        totalSheets = produced.totalSheets ?? totalSheets;
        producedSheetsCount = produced.producedSheets;
        producedPallets = produced.producedPallets;
        sheetsPerPalletVal = produced.sheetsPerPallet;
        remainingSheets = produced.remainingSheets;
        remainingPallets = produced.remainingPallets;
        fraction = produced.fraction;
      }
    }

    const remainingMinutes = productionMinutes * Math.max(0, 1 - fraction);
    // Pieces still to make — spread over the production windows (timing pass).
    const remPieces =
      mode === 'profiles'
        ? remainingProfiles ?? totalProfiles
        : remainingSheets ?? totalSheets;

    // Per-size breakdown when an order has 2+ sizes (sizes-mode only —
    // useTotalLength has no per-size structure to break out). Times are set in
    // the timing pass.
    let sizeDetails: Omit<ScheduledSizeDetail, 'start' | 'end'>[] | undefined;
    if (!order.useTotalLength && order.sizes && order.sizes.length > 1) {
      sizeDetails = [];
      // «Lastre per Fila»: a size without one, the previous size's.
      let lastPerRow = 1;
      for (let i = 0; i < order.sizes.length; i++) {
        const sz = order.sizes[i];
        const perRowI = sz?.sheetsPerRow ?? lastPerRow;
        lastPerRow = perRowI;
        const sheetsI = sz?.sheets ?? 0;
        const lengthI = sz?.length ?? 0;
        const metersI = (sheetsI * lengthI) / 1000;
        const minsI = effectiveSpeed > 0 ? metersI / effectiveSpeed : 0;
        const ppI = mode === 'profiles' ? perPackagesForOrder[i] : undefined;
        const totalPkgI =
          ppI && ppI > 0 && sheetsI > 0 ? Math.ceil(sheetsI / ppI) : undefined;

        // Per-size produced (profiles or sheets) — effective value.
        let producedProfilesI: number | undefined;
        let producedPackagesI: number | undefined;
        let remainingProfilesI: number | undefined;
        let remainingPackagesI: number | undefined;
        let producedSheetsI: number | undefined;
        let producedPalletsI: number | undefined;
        let remainingSheetsI: number | undefined;
        let remainingPalletsI: number | undefined;
        let perPalletI: number | undefined;
        // Its pallets (sheets each), as they come off the line.
        let planI: number[] | null = null;
        let sizeFraction = 0;

        if (mode === 'profiles') {
          const profI = sumEntriesForSize(order.producedProfiles, i);
          const packI = sumEntriesForSize(order.producedPackages, i);
          let effProfI = 0;
          if (profI > 0) {
            effProfI = profI;
          } else if (packI > 0 && ppI && ppI > 0) {
            effProfI = packI * ppI;
          }
          if (effProfI > 0 || packI > 0) {
            const cappedI =
              sheetsI > 0 ? Math.min(effProfI, sheetsI) : effProfI;
            producedProfilesI = cappedI;
            if (ppI && ppI > 0) {
              producedPackagesI = Math.ceil(cappedI / ppI);
              if (totalPkgI !== undefined) {
                remainingPackagesI = Math.max(
                  0,
                  totalPkgI - producedPackagesI,
                );
              }
            }
            if (sheetsI > 0) {
              remainingProfilesI = Math.max(0, sheetsI - cappedI);
              sizeFraction = cappedI / sheetsI;
            }
          }
        } else {
          const sheetsEnt = sumEntriesForSize(order.producedSheets, i);
          const perPalletEnt = firstNonZeroForSize(order.sheetsPerPallet, i);
          const palletsEnt = sumEntriesForSize(order.producedPallets, i);
          // Inherit sheetsPerPallet from the previous size in this order
          // (never from earlier orders).
          perPalletI =
            perPalletEnt > 0 ? perPalletEnt : lastSheetsPerPallet;
          if (perPalletI && perPalletI > 0) lastSheetsPerPallet = perPalletI;
          planI = palletPlan(sheetsI, perPalletI, perRowI, sz?.palletRows);
          let effSheetsI = 0;
          if (sheetsEnt > 0) {
            effSheetsI = sheetsEnt;
          } else if (palletsEnt > 0 && planI) {
            effSheetsI = sheetsOnPallets(planI, palletsEnt);
          } else if (palletsEnt > 0 && perPalletI) {
            effSheetsI = palletsEnt * perPalletI;
          }
          if (effSheetsI > 0 || palletsEnt > 0 || perPalletI || planI) {
            const cappedI =
              sheetsI > 0 ? Math.min(effSheetsI, sheetsI) : effSheetsI;
            producedSheetsI = cappedI;
            if (planI) {
              producedPalletsI = palletsReached(planI, cappedI);
              remainingPalletsI = Math.max(0, planI.length - producedPalletsI);
            } else if (perPalletI) {
              producedPalletsI = Math.ceil(cappedI / perPalletI);
              if (sheetsI > 0) {
                const totalPalI = Math.ceil(sheetsI / perPalletI);
                remainingPalletsI = Math.max(0, totalPalI - producedPalletsI);
              }
            }
            if (sheetsI > 0) {
              remainingSheetsI = Math.max(0, sheetsI - cappedI);
              sizeFraction = cappedI / sheetsI;
            }
          }
        }

        const remainingMinsI = minsI * Math.max(0, 1 - sizeFraction);

        // Per-unit (pallet/package) metrics for this size — set only if the
        // rate is known. Used by the UI's "Tempo per bancale/pacco" row and
        // the optional per-unit timeline.
        let timePerUnitMinI: number | undefined;
        let totalUnitsI: number | undefined;
        if (mode === 'profiles' && ppI && ppI > 0 && lengthI > 0 && sheetsI > 0) {
          timePerUnitMinI = (ppI * lengthI) / 1000 / effectiveSpeed;
          totalUnitsI = Math.ceil(sheetsI / ppI);
        } else if (mode === 'sheets' && planI && lengthI > 0 && effectiveSpeed > 0) {
          // (its first pallet's — they may differ: unitSheets)
          timePerUnitMinI = (planI[0] * lengthI) / 1000 / effectiveSpeed;
          totalUnitsI = planI.length;
        }

        sizeDetails.push({
          sheets: sheetsI,
          length: lengthI,
          metersM: metersI,
          productionMinutes: minsI,
          remainingMinutes: remainingMinsI,
          perPackage: ppI,
          packages: totalPkgI,
          producedProfiles: producedProfilesI,
          producedPackages: producedPackagesI,
          remainingProfiles: remainingProfilesI,
          remainingPackages: remainingPackagesI,
          sheetsPerPalletAtSize: perPalletI,
          producedSheetsAtSize: producedSheetsI,
          producedPalletsAtSize: producedPalletsI,
          remainingSheetsAtSize: remainingSheetsI,
          remainingPalletsAtSize: remainingPalletsI,
          timePerUnitMin: timePerUnitMinI,
          totalUnits: totalUnitsI,
          unitSheets: totalUnitsI !== undefined && mode === 'sheets' && planI ? planI : undefined,
        });
      }
    }

    const hasAnyProduced =
      producedProfiles !== undefined || producedSheetsCount !== undefined;
    const producedLengthM = hasAnyProduced
      ? totalLengthM * fraction
      : undefined;
    const remainingLengthM = hasAnyProduced
      ? totalLengthM * (1 - fraction)
      : undefined;

    // Per-unit (pallet/package) metrics for the order — populated only when
    // we're in sizes-mode with exactly one size and the rate is known.
    // Multi-size orders carry per-size values inside sizeDetails instead.
    let timePerUnitMinRow: number | undefined;
    let totalUnitsRow: number | undefined;
    let unitSheetsRow: number[] | undefined;
    const sizesArr = order.sizes ?? [];
    if (!order.useTotalLength && sizesArr.length === 1 && effectiveSpeed > 0) {
      const sz0 = sizesArr[0];
      const sheets0 = sz0?.sheets ?? 0;
      const length0 = sz0?.length ?? 0;
      if (sheets0 > 0 && length0 > 0) {
        if (mode === 'profiles') {
          const pp0 = perPackagesForOrder[0];
          if (pp0 && pp0 > 0) {
            timePerUnitMinRow = (pp0 * length0) / 1000 / effectiveSpeed;
            totalUnitsRow = Math.ceil(sheets0 / pp0);
          }
        } else {
          const perPallet0 =
            firstNonZeroForSize(order.sheetsPerPallet, 0) ||
            lastSheetsPerPallet;
          const plan0 = palletPlan(sheets0, perPallet0, sz0?.sheetsPerRow, sz0?.palletRows);
          if (plan0) {
            timePerUnitMinRow = (plan0[0] * length0) / 1000 / effectiveSpeed;
            totalUnitsRow = plan0.length;
            unitSheetsRow = plan0;
          }
        }
      }
    }

    drafts.push({
      effectiveSpeed,
      remPieces,
      gapNatural,
      gapRaw,
      gapUntil,
      sizePauses: sizePausesOf(order),
      sizes: sizeDetails,
      base: {
        order,
        speedMPerMin,
        totalLengthM,
        productionMinutes,
        remainingMinutes,
        packages,
        totalProfiles,
        producedProfiles,
        producedPackages,
        remainingProfiles,
        remainingPackages,
        totalSheets,
        producedSheets: producedSheetsCount,
        producedPallets,
        sheetsPerPallet: sheetsPerPalletVal,
        remainingSheets,
        remainingPallets,
        producedLengthM,
        remainingLengthM,
        timePerUnitMin: timePerUnitMinRow,
        totalUnits: totalUnitsRow,
        unitSheets: unitSheetsRow,
      },
    });
  });

  // ── Timing pass ──────────────────────────────────────────────────────────
  // A finished order / size (nothing left to run) was produced in the past, so
  // it's timed at the last working moment before the schedule start — e.g. the
  // previous Saturday's close — regardless of its position in the queue.
  const pastInstant = (): Date => lastWorkingInstant(rawStart, work);
  // Each production window enriched with what it produces (time / meters /
  // pcs), distributed in proportion to its duration.
  const enrich = (d: OrderDraft, raw: RawSegment[]): Segment[] =>
    raw.map((s) => {
      const minutes = (s.end.getTime() - s.start.getTime()) / 60_000;
      return {
        start: s.start,
        end: s.end,
        minutes,
        metersM: minutes * d.effectiveSpeed,
        pieces:
          d.remPieces !== undefined && d.base.remainingMinutes > 0
            ? Math.round((d.remPieces * minutes) / d.base.remainingMinutes)
            : undefined,
      };
    });

  // The pause from an order's `end`: `minutes` of working time, or until a
  // moment (wall-clock, whatever the schedule) — none when the queue gets
  // there only after that moment (`passed`). Where the work goes on, how long
  // it lasted and when.
  const pauseFrom = (
    end: Date,
    minutes: number,
    until: Date | null | undefined,
  ): {
    cursor: Date;
    minutes: number;
    times: Pick<ScheduledOrder, 'gapStart' | 'gapEnd'>;
    passed?: boolean;
  } => {
    if (until === undefined) {
      const g = run(end, minutes);
      return {
        cursor: g.end,
        minutes,
        times: minutes > 0 ? { gapStart: g.segments[0]?.start ?? end, gapEnd: g.end } : {},
      };
    }
    if (until && until.getTime() > end.getTime()) {
      busy.push({ start: end, end: until });
      return {
        cursor: until,
        minutes: (until.getTime() - end.getTime()) / 60_000,
        times: { gapStart: end, gapEnd: until },
      };
    }
    return { cursor: end, minutes: 0, times: {}, passed: !!until };
  };

  const rows: ScheduledOrder[] = [];
  let totalProductionMinutes = 0;
  let totalGapMinutes = 0;
  const sequence = resolveSequence(settings.queue, orders);

  if (!differsFromNatural(sequence, orders)) {
    // Form order: orders one after another, sizes in sequence within each.
    // Cursor tracks the raw schedule position (not the forward-snapped start):
    // an order with work left snaps forward to the next productive window.
    let cursor = rawStart;
    for (const d of drafts) {
      const rem = d.base.remainingMinutes;
      const start = rem > 0 ? startOf(cursor) : pastInstant();
      let { end, segments: raw } = run(start, rem);
      let sizeCursor = start;
      let sizeDetails: ScheduledSizeDetail[] | undefined;
      if (d.sizes && d.sizePauses && rem > 0) {
        // Stops between its sizes: each size runs on from the stop before it;
        // the order spans its sizes and stops, its windows are the sizes'.
        raw = [];
        sizeDetails = d.sizes.map((sd, i) => {
          const startI = startOf(sizeCursor);
          const r = run(startI, sd.remainingMinutes);
          raw.push(...r.segments);
          sizeCursor = r.end;
          if (sd.remainingMinutes > 0) end = r.end;
          const sp = d.sizePauses![i];
          const later = d.sizes!.slice(i + 1).some((s) => s.remainingMinutes > 0);
          if (!sp || !(sd.remainingMinutes > 0) || !later) {
            return { ...sd, start: startI, end: r.end };
          }
          const p = pauseFrom(r.end, sp.minutes, sp.until);
          totalGapMinutes += p.minutes;
          sizeCursor = p.cursor;
          return p.passed
            ? { ...sd, start: startI, end: r.end, gapAfterMin: 0, gapPassed: true }
            : { ...sd, start: startI, end: r.end, gapAfterMin: p.minutes, ...p.times };
        });
        raw = mergeAdjacent(raw);
      } else {
        sizeDetails = d.sizes?.map((sd) => {
          const startI = startOf(sizeCursor);
          const endI = run(startI, sd.remainingMinutes).end;
          sizeCursor = endI;
          return { ...sd, start: startI, end: endI };
        });
      }
      const segments = enrich(d, raw);
      // A finished order adds no real gap and must not push the cursor forward —
      // keep it (and any following finished orders) at the last working moment
      // instead of dragging them past the weekend into the next window.
      // (the last order's pause has nothing to hold: none)
      const isLast = d === drafts[drafts.length - 1];
      let gap: Pick<ScheduledOrder, 'gapStart' | 'gapEnd' | 'gapPassed'> = {};
      let gapMin = d.gapUntil === undefined ? d.gapNatural : 0;
      if (rem > 0) {
        const p = pauseFrom(end, d.gapNatural, isLast ? undefined : d.gapUntil);
        totalGapMinutes += p.minutes;
        cursor = p.cursor;
        gapMin = p.minutes;
        gap = p.passed ? { gapPassed: true } : p.times;
      } else {
        cursor = end;
      }
      rows.push({
        ...d.base,
        start,
        end,
        segments: segments.length > 1 ? segments : undefined,
        sizeDetails,
        gapAfterMin: gapMin,
        ...gap,
      });
      totalProductionMinutes += rem;
    }
  } else {
    // Custom queue: run the steps (a size, or a whole single-size / total-
    // meters order) in the queue's sequence, possibly interleaving orders. Rows
    // stay in form order; each order spans its first to last step, its windows
    // are the union of its steps' (→ "split into parts" when interleaved).
    const stepRem = (s: SeqStep): number => {
      const d = drafts[s.orderIdx];
      return s.sizeIdx === null
        ? d.base.remainingMinutes
        : (d.sizes?.[s.sizeIdx]?.remainingMinutes ?? 0);
    };
    const working = sequence.filter((s) => stepRem(s) > 0);
    // The queue re-arranges sizes within a block only, so a block's pause (on
    // its last order) comes after the block's last step, wherever the queue put
    // that order's own steps.
    const blockOf = blockIndexes(orders, settings.gapMode);
    const blockEnd = new Map<number, number>();
    blockOf.forEach((b, i) => blockEnd.set(b, i));
    const lastStepOf = new Map<number, SeqStep>();
    for (const s of working) lastStepOf.set(blockOf[s.orderIdx], s);
    const timed = new Map<string, { start: Date; end: Date; raw: RawSegment[] }>();
    const gapOf = new Map<number, number>();
    const gapTimesOf = new Map<
      number,
      Pick<ScheduledOrder, 'gapStart' | 'gapEnd' | 'gapPassed'>
    >();
    const key = (s: SeqStep) => `${s.orderIdx}:${s.sizeIdx ?? '*'}`;
    // The stops after sizes, by step.
    const sizeGapOf = new Map<
      string,
      Pick<ScheduledSizeDetail, 'gapAfterMin' | 'gapStart' | 'gapEnd' | 'gapPassed'>
    >();
    let cursor = rawStart;
    working.forEach((s, i) => {
      const start = startOf(cursor);
      const { end, segments: raw } = run(start, stepRem(s));
      timed.set(key(s), { start, end, raw });
      cursor = end;
      // The stop after this size, when more work follows.
      const sp = s.sizeIdx === null ? undefined : drafts[s.orderIdx].sizePauses?.[s.sizeIdx];
      if (sp && i < working.length - 1) {
        const p = pauseFrom(end, sp.minutes, sp.until);
        totalGapMinutes += p.minutes;
        cursor = p.cursor;
        sizeGapOf.set(
          key(s),
          p.passed ? { gapAfterMin: 0, gapPassed: true } : { gapAfterMin: p.minutes, ...p.times },
        );
      }
      // The block's pause once its work is done, unless nothing follows it.
      const b = blockOf[s.orderIdx];
      const closer = blockEnd.get(b)!;
      const { gapRaw: gap, gapUntil: until } = drafts[closer];
      if (
        lastStepOf.get(b) === s &&
        i < working.length - 1 &&
        (gap > 0 || until !== undefined)
      ) {
        const p = pauseFrom(end, gap, until);
        totalGapMinutes += p.minutes;
        if (p.minutes > 0) gapOf.set(closer, p.minutes);
        gapTimesOf.set(closer, p.passed ? { gapPassed: true } : p.times);
        cursor = p.cursor;
      }
    });

    drafts.forEach((d, orderIdx) => {
      const own = d.sizes
        ? d.sizes.map((_, sizeIdx) => timed.get(key({ orderIdx, sizeIdx })))
        : [timed.get(key({ orderIdx, sizeIdx: null }))];
      const live = own.filter((t): t is NonNullable<typeof t> => !!t);
      const past = pastInstant();
      const start = live.length
        ? new Date(Math.min(...live.map((t) => t.start.getTime())))
        : past;
      const end = live.length
        ? new Date(Math.max(...live.map((t) => t.end.getTime())))
        : past;
      // Union of the steps' windows, in time order, merging back-to-back ones.
      const raw = mergeAdjacent(
        live
          .flatMap((t) => t.raw)
          .sort((a, b) => a.start.getTime() - b.start.getTime()),
      );
      const segments = enrich(d, raw);
      const sizeDetails = d.sizes?.map((sd, sizeIdx) => {
        const t = own[sizeIdx];
        return {
          ...sd,
          start: t?.start ?? past,
          end: t?.end ?? past,
          ...sizeGapOf.get(key({ orderIdx, sizeIdx })),
        };
      });
      rows.push({
        ...d.base,
        start,
        end,
        segments: segments.length > 1 ? segments : undefined,
        sizeDetails,
        gapAfterMin: gapOf.get(orderIdx) ?? 0,
        ...gapTimesOf.get(orderIdx),
      });
      totalProductionMinutes += d.base.remainingMinutes;
    });
  }

  // endAt is the latest end across all rows (a finished order may be timed in
  // the past, so it isn't necessarily the last row). startAt is the earliest
  // start of the work left — so the total duration reflects the remaining
  // span, not the weekend gap behind already-finished rows.
  const endAt = new Date(
    Math.max(...rows.map((r) => r.end.getTime())),
  );
  const liveRows = rows.filter((r) => r.remainingMinutes > 0);
  const resultStartAt = liveRows.length
    ? new Date(Math.min(...liveRows.map((r) => r.start.getTime())))
    : (rows[0]?.start ?? startAt);

  const productName = settings.productName?.trim();
  return {
    rows,
    startAt: resultStartAt,
    endAt,
    totalProductionMinutes,
    totalGapMinutes,
    totalDurationMinutes: Math.max(
      0,
      (endAt.getTime() - resultStartAt.getTime()) / 60_000,
    ),
    totalPackages,
    mode,
    productName: productName ? productName : undefined,
    stops: lineStops(busy, resultStartAt, endAt),
    hold:
      holding && settings.hold
        ? {
            start: new Date(settings.hold.from),
            end: holdUntil!,
            reason: settings.hold.reason,
          }
        : undefined,
  };
}

/** Production progress of a saved schedule as of `now`. Each order (and each
 *  size of a multi-size order) is treated as its own [start,end] span from the
 *  saved result: a span finished before `now` is fully produced, one straddling
 *  `now` is filled by the fraction of its production time elapsed, later ones
 *  keep the entered amount. Counts are cumulative (already-produced + elapsed).
 *  Feeds the "update to now" / calibrate flow by pre-filling produced fields. */
export function progressAsOf(
  result: ScheduleResult,
  now: Date,
  snapshot: ScheduleSnapshot,
): ScheduleProgress {
  const work: Work = {
    weekend: snapshot.weekend,
    schedule: snapshot.schedule,
    allDay: !!snapshot.noLimits,
    lineOn: dateOf(snapshot.lineOnAt),
  };
  const buf: Buffers = {
    warmup: Math.max(0, snapshot.warmupMinutes),
    shutdown: Math.max(0, snapshot.shutdownMinutes),
  };
  const isProfiles = result.mode === 'profiles';

  // Cumulative pieces for a [start,end] span producing `remaining` of `total`
  // over `remMin` production minutes (rounded to whole pieces).
  const cumPieces = (
    start: Date,
    end: Date,
    remMin: number,
    total: number,
    remaining: number,
  ): number => {
    const original = total - remaining;
    if (now.getTime() >= end.getTime()) return total;
    if (now.getTime() <= start.getTime() || remMin <= 0 || remaining <= 0)
      return original;
    const frac = Math.min(
      1,
      Math.max(0, productionMinutesBetween(start, now, work, buf) / remMin),
    );
    return original + Math.round(frac * remaining);
  };

  const orders: OrderProgress[] = result.rows.map((row) => {
    // Total-meters mode: track meters (unrounded) instead of pieces.
    if (row.order.useTotalLength) {
      const total = row.totalLengthM;
      const remaining = row.remainingLengthM ?? total;
      const original = total - remaining;
      let cum: number;
      if (now.getTime() >= row.end.getTime()) cum = total;
      else if (
        now.getTime() <= row.start.getTime() ||
        row.remainingMinutes <= 0 ||
        remaining <= 0
      )
        cum = original;
      else {
        const frac = Math.min(
          1,
          Math.max(
            0,
            productionMinutesBetween(row.start, now, work, buf) /
              row.remainingMinutes,
          ),
        );
        cum = original + frac * remaining;
      }
      return {
        orderId: row.order.id,
        done: cum >= total - 1e-6,
        producedLengthM: cum,
      };
    }

    // Multi-size: each size is its own sequential span from the result.
    if (row.sizeDetails && row.sizeDetails.length > 1) {
      const totals = row.sizeDetails.map((sd) => sd.sheets);
      const perSize = row.sizeDetails.map((sd) => {
        const remaining =
          (isProfiles ? sd.remainingProfiles : sd.remainingSheetsAtSize) ??
          sd.sheets;
        return cumPieces(
          sd.start,
          sd.end,
          sd.remainingMinutes,
          sd.sheets,
          remaining,
        );
      });
      return {
        orderId: row.order.id,
        done: perSize.every((c, i) => c >= totals[i]),
        producedCountPerSize: perSize,
      };
    }

    // Single size / no breakdown.
    const total = calculateTotalProfiles(row.order) ?? 0;
    const remaining =
      (isProfiles ? row.remainingProfiles : row.remainingSheets) ?? total;
    const cum = cumPieces(
      row.start,
      row.end,
      row.remainingMinutes,
      total,
      remaining,
    );
    return {
      orderId: row.order.id,
      done: total > 0 ? cum >= total : now.getTime() >= row.end.getTime(),
      producedCountPerSize: total > 0 ? [cum] : undefined,
    };
  });

  return { now, orders };
}

export function splitDuration(totalMinutes: number): {
  days: number;
  hours: number;
  minutes: number;
} {
  const total = Math.max(0, Math.round(totalMinutes));
  return {
    days: Math.floor(total / 1440),
    hours: Math.floor((total % 1440) / 60),
    minutes: total % 60,
  };
}
