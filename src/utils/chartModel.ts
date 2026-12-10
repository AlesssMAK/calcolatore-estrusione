// «Grafico»: a calc on a time scale — each order a figure (its sizes sections
// in it, their groups framed), the pauses between orders and between sizes,
// the line's stops (nights, weekends, «Ferma fino a…»), the blocks. A long
// stretch with nothing made is squeezed on the scale (the figure says how
// long it is), so a weekend doesn't take the screen.

import type {
  CalculatorMode,
  PauseReasonSnapshot,
  ScheduleResult,
  ScheduledOrder,
} from '../types';
import { calculateTotalProfiles } from './calculator';
import { busyOf, lineStops, resultStops, type Span } from './lineStops';
import { groupOf, groupRuns } from './sizeGroups';

/** Where a tap on the chart leads: the order, its size or a pause in the
 *  form (`formIdx`: the order's place there; null — a completed order, only
 *  in the results now). */
export type ChartTarget =
  | { kind: 'order'; orderId: string; formIdx: number | null }
  | { kind: 'size'; orderId: string; formIdx: number | null; sizeIdx: number }
  | { kind: 'pause'; orderId: string; formIdx: number | null; sizeIdx?: number };

/** A size in an order's figure. */
export interface ChartSection {
  sizeIdx: number;
  start: Date;
  end: Date;
  /** "200 × 2500" */
  label: string;
  /** Production minutes left of it. */
  minutes: number;
  /** Its group's number (1, 2…), when the order is split in groups (else 0). */
  group: number;
  groupTitle?: string;
}

/** What's made in a stretch of an order: pieces (none known: an order of
 *  total meters), meters, production minutes — made evenly over its working
 *  time in it. */
export interface ChartAmount {
  start: Date;
  end: Date;
  count?: number;
  meters: number;
  minutes: number;
}

/** An order on the chart: a figure from its start to its end — or, with a
 *  production order of its own («Organizza › Produzione») that runs other
 *  orders' sizes among its own, one per run of its sizes (`part`). */
export interface ChartPiece {
  key: string;
  orderId: string;
  /** #N, as in the results (the completed orders first). */
  n: number;
  formIdx: number | null;
  orderNumber?: string;
  product?: string;
  start: Date;
  end: Date;
  minutes: number;
  done: boolean;
  /** Its sizes in one line (an order of one size, of total meters, done). */
  label: string;
  /** Two sizes or more: each one's stretch (else none). */
  sections: ChartSection[];
  /** How its groups look (Order.sizeGroupStyle.fill: 0 none, 1 pink, 2
   *  amber, 3 green). */
  groupFill?: number;
  part?: { k: number; of: number };
  /** The order in production: what's made of it already, before now (the
   *  figure starts there). */
  made?: { start: Date; end: Date; minutes: number };
  /** What's made in it, stretch by stretch (its sizes, what was made of it
   *  before the plan). */
  amounts: ChartAmount[];
}

export interface ChartPause {
  key: string;
  start: Date;
  end: Date;
  /** Working minutes (a pause "until" a moment: the wall-clock span). */
  minutes: number;
  /** A pause until a moment (Fino a). */
  until: boolean;
  reason?: PauseReasonSnapshot;
  /** Between two sizes of an order (drawn in its figure). */
  inOrder: boolean;
  target: ChartTarget;
}

/** The line standing still — or stopped until a moment (`hold`). */
export interface ChartStop {
  key: string;
  start: Date;
  end: Date;
  hold?: { reason?: PauseReasonSnapshot };
}

export interface ChartBlock {
  n: number;
  start: Date;
  end: Date;
  /** How many orders in it. */
  orders: number;
}

export interface ChartModel {
  start: Date;
  end: Date;
  pieces: ChartPiece[];
  pauses: ChartPause[];
  stops: ChartStop[];
  /** Only with two blocks or more. */
  blocks: ChartBlock[];
  /** When production runs (the rest of the scale is idle: it may squeeze). */
  busy: Span[];
  /** What its pieces are: sheets / profiles. */
  unit: 'sheets' | 'profiles';
}

const t = (d: Date | string) => new Date(d).getTime();
const MIN = 60_000;

const rowDone = (r: ScheduledOrder) =>
  r.completed === true || (r.productionMinutes >= 0.5 && r.remainingMinutes < 0.5);

const sizeLabel = (sheets?: number, length?: number) =>
  `${sheets || '—'} × ${length || '—'}`;

/** An order's sizes in one line ("1200 m" for total meters). */
function rowLabel(r: ScheduledOrder): string {
  const o = r.order;
  if (o.useTotalLength) return o.totalLengthM ? `${o.totalLengthM} m` : '';
  const sizes = (o.sizes ?? []).filter((s) => s?.sheets || s?.length);
  if (sizes.length > 0) return sizes.map((s) => sizeLabel(s.sheets, s.length)).join(', ');
  return o.sheets || o.sheetLengthMm ? sizeLabel(o.sheets, o.sheetLengthMm) : '';
}

/** A step of production: a size of an order of several, or a whole order. */
interface Step {
  row: number;
  sizeIdx: number | null;
  start: number;
  end: number;
}

function stepsOf(r: ScheduledOrder, row: number): Step[] {
  const details = r.sizeDetails ?? [];
  if (!r.completed && details.length > 1) {
    return details.flatMap((d, sizeIdx) =>
      t(d.end) > t(d.start) ? [{ row, sizeIdx, start: t(d.start), end: t(d.end) }] : [],
    );
  }
  return t(r.end) > t(r.start) ? [{ row, sizeIdx: null, start: t(r.start), end: t(r.end) }] : [];
}

/** What a calc makes from `from` to `to`: its orders worked on, the pieces
 *  (null: none known — total meters only), the meters, the production
 *  minutes; how long the line stands still in it. */
export interface PeriodTotals {
  orders: number;
  count: number | null;
  meters: number;
  minutes: number;
  stopMinutes: number;
}

export function periodTotals(m: ChartModel, from: Date, to: Date): PeriodTotals {
  const f = t(from);
  const e = t(to);
  const busy = mergeSpans(m.busy);
  /** Working time between `a` and `b` (none known: the clock's). */
  const working = (a: number, b: number) => {
    if (b <= a) return 0;
    const n = busy.reduce((n, s) => n + Math.max(0, Math.min(t(s.end), b) - Math.max(t(s.start), a)), 0);
    return n;
  };
  const orders = new Set<string>();
  let count = 0;
  let counted = false;
  let meters = 0;
  let minutes = 0;
  for (const p of m.pieces) {
    for (const a of p.amounts) {
      const a0 = t(a.start);
      const a1 = t(a.end);
      if (a1 <= f || a0 >= e || a1 <= a0) continue;
      const all = working(a0, a1);
      const inside = all > 0 ? working(Math.max(a0, f), Math.min(a1, e)) : Math.min(a1, e) - Math.max(a0, f);
      const frac = inside / (all > 0 ? all : a1 - a0);
      if (inside < 30_000) continue;
      orders.add(p.orderId);
      minutes += a.minutes * frac;
      meters += a.meters * frac;
      if (a.count != null) {
        count += a.count * frac;
        counted = true;
      }
    }
  }
  const stopMinutes =
    m.stops.reduce((n, s) => n + Math.max(0, Math.min(t(s.end), e) - Math.max(t(s.start), f)), 0) / MIN;
  return { orders: orders.size, count: counted ? Math.round(count) : null, meters, minutes, stopMinutes };
}

/** `spans` as one where they overlap or touch, in time order. */
export function mergeSpans(spans: Span[]): Span[] {
  const list = spans
    .map((s) => ({ start: t(s.start), end: t(s.end) }))
    .filter((s) => s.end > s.start)
    .sort((a, b) => a.start - b.start);
  const out: { start: number; end: number }[] = [];
  for (const s of list) {
    const last = out[out.length - 1];
    if (last && s.start <= last.end) last.end = Math.max(last.end, s.end);
    else out.push({ ...s });
  }
  return out.map((s) => ({ start: new Date(s.start), end: new Date(s.end) }));
}

/** `spans` with `cut` taken out of them (the pieces left a minute or more). */
export function subtractSpans(spans: Span[], cut: Span[]): Span[] {
  let out = spans.map((s) => ({ start: t(s.start), end: t(s.end) }));
  for (const c of cut) {
    const cs = t(c.start);
    const ce = t(c.end);
    out = out.flatMap((s) =>
      ce <= s.start || cs >= s.end
        ? [s]
        : [
            ...(cs > s.start ? [{ start: s.start, end: cs }] : []),
            ...(ce < s.end ? [{ start: ce, end: s.end }] : []),
          ],
    );
  }
  return out
    .filter((s) => s.end - s.start >= MIN)
    .map((s) => ({ start: new Date(s.start), end: new Date(s.end) }));
}

/** Minutes of `r` made between `from` and `to` (its production windows; none
 *  kept: the clock's). */
function madeBetween(r: ScheduledOrder, from: number, to: number): number {
  if (!r.segments?.length) return (to - from) / MIN;
  return r.segments.reduce(
    (m, s) => m + Math.max(0, Math.min(t(s.end), to) - Math.max(t(s.start), from)) / MIN,
    0,
  );
}

/**
 * The chart of a calc: `result` (the orders in the form) and `completed`
 * (those already made, with the times they ran). `now`: the result's now —
 * the order in production then starts with what's made of it. `followPlan`
 * (a calc published to Produzione: its plan runs on as time passes): what
 * ends by `now` is made, the order on the line made up to it.
 */
export function chartModel(
  result: Pick<ScheduleResult, 'rows' | 'startAt' | 'endAt' | 'stops' | 'hold'> & {
    mode?: CalculatorMode;
  },
  completed: ScheduledOrder[] = [],
  now?: Date,
  { followPlan = false }: { followPlan?: boolean } = {},
): ChartModel | null {
  const live = result.rows.filter((r) => !r.completed);
  const rows = [...completed, ...live];
  const profiles = result.mode === 'profiles';
  /** Of what's left of `whole` (its minutes), `left` minutes' worth. */
  const share = (whole: number, minutes: number, left: number) =>
    minutes > 0 ? (whole * left) / minutes : whole;
  const formIdx = (i: number) => (i < completed.length ? null : i - completed.length);

  // The pieces: the steps in time, a run of the same order's one figure.
  const steps = rows
    .flatMap((r, i) => stepsOf(r, i))
    .sort((a, b) => a.start - b.start || a.row - b.row);
  const runs: Step[][] = [];
  for (const s of steps) {
    const last = runs[runs.length - 1];
    if (last && last[0].row === s.row) last.push(s);
    else runs.push([s]);
  }
  const runsOf = new Map<number, number>();
  runs.forEach((run) => runsOf.set(run[0].row, (runsOf.get(run[0].row) ?? 0) + 1));
  const seen = new Map<number, number>();
  const pieces: ChartPiece[] = runs.map((run) => {
    const i = run[0].row;
    const r = rows[i];
    const k = (seen.get(i) ?? 0) + 1;
    seen.set(i, k);
    const of = runsOf.get(i) ?? 1;
    const sizes = r.order.sizes ?? [];
    const groups = sizes.map(groupOf);
    const grouped = groupRuns(
      sizes.map((_, j) => j),
      groups,
    );
    const groupNo = new Map<number, number>();
    if (grouped.length > 1) grouped.forEach((g, n) => g.forEach((j) => groupNo.set(j, n + 1)));
    const amounts: ChartAmount[] = run.map((s) => {
      const span = { start: new Date(s.start), end: new Date(s.end) };
      if (s.sizeIdx != null) {
        const d = r.sizeDetails![s.sizeIdx];
        return {
          ...span,
          count: (profiles ? d.remainingProfiles : d.remainingSheetsAtSize) ?? share(d.sheets, d.productionMinutes, d.remainingMinutes),
          meters: share(d.metersM, d.productionMinutes, d.remainingMinutes),
          minutes: d.remainingMinutes,
        };
      }
      const total = r.order.useTotalLength ? undefined : calculateTotalProfiles(r.order);
      return r.completed
        ? { ...span, count: total, meters: r.totalLengthM, minutes: r.productionMinutes }
        : {
            ...span,
            count:
              total == null
                ? undefined
                : ((profiles ? r.remainingProfiles : r.remainingSheets) ??
                  share(total, r.productionMinutes, r.remainingMinutes)),
            meters: r.remainingLengthM ?? share(r.totalLengthM, r.productionMinutes, r.remainingMinutes),
            minutes: r.remainingMinutes,
          };
    });
    const sections: ChartSection[] = run.flatMap((s) => {
      if (s.sizeIdx == null) return [];
      const d = r.sizeDetails![s.sizeIdx];
      const group = groupNo.get(s.sizeIdx) ?? 0;
      const title = r.order.sizeGroupTitles?.[`g${groups[s.sizeIdx]}`]?.trim();
      return [
        {
          sizeIdx: s.sizeIdx,
          start: new Date(s.start),
          end: new Date(s.end),
          label: sizeLabel(d.sheets, d.length),
          minutes: d.remainingMinutes,
          group,
          groupTitle: group && title ? title : undefined,
        },
      ];
    });
    return {
      key: `${r.order.id}:${k}`,
      orderId: r.order.id,
      n: i + 1,
      formIdx: formIdx(i),
      orderNumber: r.order.orderNumber?.trim() || undefined,
      product: r.order.productName?.trim() || undefined,
      start: new Date(run[0].start),
      end: new Date(run[run.length - 1].end),
      minutes:
        sections.length > 0
          ? sections.reduce((m, s) => m + s.minutes, 0)
          : r.completed
            ? r.productionMinutes
            : r.remainingMinutes,
      done: rowDone(r),
      label: rowLabel(r),
      sections,
      groupFill: grouped.length > 1 ? r.order.sizeGroupStyle?.fill : undefined,
      part: of > 1 ? { k, of } : undefined,
      amounts,
    };
  });

  // A published plan runs on: what ends by now is made.
  const at = now ? t(now) : null;
  if (followPlan && at != null) {
    for (const p of pieces) if (!p.done && p.formIdx != null && t(p.end) <= at) p.done = true;
  }
  // The order in production (it starts now, some of it made): what's made
  // of it, right before — after the orders made, as it ran; following the
  // plan, up to now too.
  const running = pieces
    .filter((p) => !p.done && p.formIdx != null && !(p.part && p.part.k > 1))
    .sort((a, b) => t(a.start) - t(b.start))[0];
  const runningRow = running ? rows[running.n - 1] : undefined;
  const onLine =
    !!running &&
    !!runningRow &&
    at != null &&
    (followPlan ? t(running.start) <= at : Math.abs(t(runningRow.start) - at) < 2 * MIN);
  if (onLine) {
    const before0 = Math.max(0, runningRow.productionMinutes - runningRow.remainingMinutes);
    const ended = completed.map((r) => t(r.gapEnd ?? r.end)).filter((e) => e <= at);
    const from = Math.max(t(running.start) - before0 * MIN, ...ended);
    const upTo = followPlan ? at : t(running.start);
    const minutes = before0 + (followPlan ? madeBetween(runningRow, t(running.start), at) : 0);
    if (minutes >= 0.5 && from < upTo) {
      // (what was made before the plan: the rest are its sizes' own)
      const planned = t(running.start);
      if (before0 >= 0.5 && from < planned) {
        const made = profiles ? runningRow.producedProfiles : runningRow.producedSheets;
        running.amounts.unshift({
          start: new Date(from),
          end: new Date(planned),
          count: runningRow.order.useTotalLength ? undefined : (made ?? 0),
          meters: runningRow.producedLengthM ?? 0,
          minutes: before0,
        });
      }
      running.made = { start: new Date(from), end: new Date(upTo), minutes };
      running.start = new Date(Math.min(from, t(running.start)));
    }
  }

  // The pauses: after an order (closing its block), after a size.
  const pauses: ChartPause[] = rows.flatMap((r, i) => {
    const order = { orderId: r.order.id, formIdx: formIdx(i) };
    const own: ChartPause[] =
      r.gapAfterMin > 0 && r.gapStart && r.gapEnd && t(r.gapEnd) > t(r.gapStart)
        ? [
            {
              key: `${r.order.id}:pause`,
              start: new Date(r.gapStart),
              end: new Date(r.gapEnd),
              minutes: r.gapAfterMin,
              until: !!r.order.gapUntil,
              reason: r.order.gapReason,
              inOrder: false,
              target: { kind: 'pause', ...order },
            },
          ]
        : [];
    const bySize = (r.sizeDetails ?? []).flatMap((d, sizeIdx): ChartPause[] =>
      (d.gapAfterMin ?? 0) > 0 && d.gapStart && d.gapEnd && t(d.gapEnd) > t(d.gapStart)
        ? [
            {
              key: `${r.order.id}:pause:${sizeIdx}`,
              start: new Date(d.gapStart),
              end: new Date(d.gapEnd),
              minutes: d.gapAfterMin!,
              until: !!r.order.sizes?.[sizeIdx]?.gapUntil,
              reason: r.order.sizes?.[sizeIdx]?.gapReason,
              inOrder: true,
              target: { kind: 'pause', ...order, sizeIdx },
            },
          ]
        : [],
    );
    return [...bySize, ...own];
  });

  const ends = [
    ...pieces.flatMap((p) => [t(p.start), t(p.end)]),
    ...pauses.flatMap((p) => [t(p.start), t(p.end)]),
    ...(result.hold ? [t(result.hold.start), t(result.hold.end)] : []),
  ];
  if (pieces.length === 0 || ends.length === 0) return null;
  const start = new Date(Math.min(...ends));
  const end = new Date(Math.max(...ends));

  // The stops: between the orders made (their own windows say it), and the
  // schedule's ahead — not the stretch between the two (the order in
  // production was made in it). «Ferma fino a…» over them, as it is.
  const doneEnd = completed.length
    ? Math.max(...completed.map((r) => t(r.gapEnd ?? r.end)))
    : null;
  const doneStops = doneEnd
    ? lineStops(busyOf(completed), start, new Date(doneEnd))
    : [];
  const liveStops = live.length > 0 ? resultStops({ ...result, rows: live }) : [];
  const hold = result.hold && t(result.hold.end) > t(result.hold.start) ? result.hold : null;
  const stops: ChartStop[] = [
    ...subtractSpans([...doneStops, ...liveStops], hold ? [hold] : []).map((s, k) => ({
      key: `stop:${k}`,
      start: s.start,
      end: s.end,
    })),
    ...(hold
      ? [
          {
            key: 'hold',
            start: new Date(hold.start),
            end: new Date(hold.end),
            hold: { reason: hold.reason },
          },
        ]
      : []),
  ].sort((a, b) => t(a.start) - t(b.start));

  // The blocks of the queue (the orders in the form, not the new ones
  // waiting for one): the orders between two pauses.
  const ranges: number[][] = [[]];
  live.forEach((r, k) => {
    if (r.order.unplaced) return;
    ranges[ranges.length - 1].push(completed.length + k);
    if ((r.gapAfterMin > 0 || r.gapPassed) && k < live.length - 1) ranges.push([]);
  });
  const filled = ranges.filter((g) => g.length > 0);
  const blocks: ChartBlock[] = [];
  if (filled.length > 1) {
    ranges.forEach((g, k) => {
      const mine = pieces.filter((p) => g.includes(p.n - 1));
      if (mine.length === 0) return;
      blocks.push({
        n: k + 1,
        start: new Date(Math.min(...mine.map((p) => t(p.start)))),
        end: new Date(Math.max(...mine.map((p) => t(p.end)))),
        orders: new Set(mine.map((p) => p.n)).size,
      });
    });
  }

  // Production: the orders' windows (a stop in an order is idle too).
  const busy = [
    ...(running?.made ? [{ start: running.made.start, end: running.made.end }] : []),
    ...rows.flatMap((r) =>
    r.segments?.length
      ? r.segments.map((s) => ({ start: new Date(s.start), end: new Date(s.end) }))
      : t(r.end) > t(r.start)
        ? [{ start: new Date(r.start), end: new Date(r.end) }]
        : [],
    ),
  ];

  return { start, end, pieces, pauses, stops, blocks, busy, unit: profiles ? 'profiles' : 'sheets' };
}

/** A stretch of the scale: [t0, t1] drawn over [p0, p1] (px). */
export interface AxisSpan {
  t0: number;
  t1: number;
  p0: number;
  p1: number;
  /** Longer than it's drawn (nothing made in it). */
  squeezed: boolean;
}

export interface ChartAxis {
  spans: AxisSpan[];
  length: number;
  /** Where a moment is on the scale (px). */
  pos: (d: Date | number) => number;
  /** The moment at a place on the scale (ms). */
  time: (p: number) => number;
}

/**
 * The scale: `pxPerHour` where something is made; a stretch with nothing made
 * (a stop, a pause, the time between) longer than `cap` px drawn `cap` long —
 * each of `marks` (the stops' and pauses' edges) cutting it, so each of them
 * squeezes on its own.
 */
export function chartAxis(
  start: Date,
  end: Date,
  busy: Span[],
  marks: Date[],
  pxPerHour: number,
  cap: number,
): ChartAxis {
  const from = t(start);
  const to = t(end);
  const perMs = pxPerHour / 3_600_000;
  const cuts = [...new Set(marks.map(t))].filter((m) => m > from && m < to);
  const idle = lineStops(busy, start, end).flatMap((s) => {
    const inner = cuts.filter((c) => c > t(s.start) && c < t(s.end)).sort((a, b) => a - b);
    const edges = [t(s.start), ...inner, t(s.end)];
    return edges.slice(1).map((e, k) => ({ start: edges[k], end: e }));
  });
  const spans: AxisSpan[] = [];
  let p = 0;
  let cursor = from;
  const push = (t0: number, t1: number, squeezeIt: boolean) => {
    if (t1 <= t0) return;
    const len = (t1 - t0) * perMs;
    const squeezed = squeezeIt && len > cap;
    const p1 = p + (squeezed ? cap : len);
    spans.push({ t0, t1, p0: p, p1, squeezed });
    p = p1;
  };
  for (const s of idle) {
    push(cursor, s.start, false);
    push(Math.max(cursor, s.start), s.end, true);
    cursor = Math.max(cursor, s.end);
  }
  push(cursor, to, false);
  if (spans.length === 0) spans.push({ t0: from, t1: to, p0: 0, p1: 0, squeezed: false });

  const pos = (d: Date | number) => {
    const x = typeof d === 'number' ? d : t(d);
    if (x <= spans[0].t0) return spans[0].p0;
    let lo = 0;
    let hi = spans.length - 1;
    while (lo < hi) {
      const mid = (lo + hi + 1) >> 1;
      if (spans[mid].t0 <= x) lo = mid;
      else hi = mid - 1;
    }
    const s = spans[lo];
    if (x >= s.t1) return s.p1;
    return s.p0 + ((x - s.t0) / (s.t1 - s.t0)) * (s.p1 - s.p0);
  };
  const time = (at: number) => {
    const s = spans.find((x) => at <= x.p1) ?? spans[spans.length - 1];
    if (at <= s.p0 || s.p1 === s.p0) return s.t0;
    return s.t0 + ((Math.min(at, s.p1) - s.p0) / (s.p1 - s.p0)) * (s.t1 - s.t0);
  };
  return { spans, length: p, pos, time };
}

/** The scale's ticks: every `stepMin` (from midnight) where nothing is
 *  squeezed; `day` on the first of each day (and the first of all). */
export function chartTicks(
  axis: ChartAxis,
  stepMin: number,
): { at: number; p: number; day: boolean }[] {
  const out: { at: number; p: number; day: boolean }[] = [];
  let lastDay = '';
  for (const s of axis.spans) {
    if (s.squeezed) continue;
    const first = new Date(s.t0);
    first.setSeconds(0, 0);
    const mins = first.getHours() * 60 + first.getMinutes();
    first.setMinutes(first.getMinutes() + ((stepMin - (mins % stepMin)) % stepMin));
    for (let x = first.getTime(); x <= s.t1; ) {
      const d = new Date(x);
      const day = d.toDateString();
      if (!(out.length > 0 && out[out.length - 1].at >= x)) {
        out.push({ at: x, p: axis.pos(x), day: day !== lastDay });
        lastDay = day;
      }
      d.setMinutes(d.getMinutes() + stepMin);
      x = d.getTime();
    }
  }
  return out;
}
