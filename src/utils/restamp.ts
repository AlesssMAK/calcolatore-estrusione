import type { FormValues } from '../formSchema';
import type { CalculatorMode, ProducedEntry, ScheduledOrder } from '../types';
import { SIZE_ENTRY_GROUPS } from './sizeEntries';

type Order = FormValues['orders'][number];
type Settings = FormValues['settings'];
type Entries = (ProducedEntry | null | undefined)[] | null | undefined;
type Field = keyof Order;

/** Where a tracked calc stands now: its orders still to make as an advance
 *  to now stamps them, and the ones done since. */
export interface FreshProgress {
  values: FormValues;
  done: ScheduledOrder[];
}

export interface Restamped {
  values: FormValues;
  /** The orders now marked made that way, by id: their rows as the plan
   *  made them (the times they ran), for the completed list. */
  done: Map<string, ScheduledOrder>;
  /** Orders back in the form, out of the completed list (by id): the time
   *  had made them, the calc hadn't started (see unstart). */
  undone?: Set<string>;
}

// A total-meters order: one flat run of batches (count × length).
const batchFields = (mode: CalculatorMode): Field[] =>
  mode === 'profiles'
    ? ['producedProfiles', 'producedItemLength', 'profilesPerPackage', 'producedPackages']
    : ['producedSheets', 'producedItemLength', 'sheetsPerPallet', 'producedPallets'];
const sizeFields = (mode: CalculatorMode): readonly Field[] =>
  SIZE_ENTRY_GROUPS[mode === 'profiles' ? 1 : 0];

const entries = (o: Order, f: Field) => (o[f] as Entries) ?? [];
const tagOf = (e: ProducedEntry | null | undefined, p: number) => e?.sizeIndex ?? p;
const filled = (v: unknown): v is number =>
  typeof v === 'number' && Number.isFinite(v) && v !== 0;

// What was entered, nothing else: the empty rows a size block seeds, a 0 and
// a hole all read as nothing (as the calculator reads them).
const sizeKey = (o: Order, fields: readonly Field[], s: number) =>
  JSON.stringify(
    fields.map((f) =>
      entries(o, f).flatMap((e, p) => (tagOf(e, p) === s && filled(e?.value) ? [e.value] : [])),
    ),
  );
const batchKey = (o: Order, fields: readonly Field[]) =>
  JSON.stringify(
    fields.map((f) => entries(o, f).flatMap((e, p) => (filled(e?.value) ? [[p, e.value]] : []))),
  );

/** What an order's produced is kept in: its sizes' rows, a total-meters
 *  order's batches. */
export const producedFields = (mode: CalculatorMode): Field[] => [
  ...new Set([...batchFields(mode), ...sizeFields(mode)]),
];

/** An order the plan has made by now: every size (all the meters) produced. */
export function madeOrder(o: Order, mode: CalculatorMode): Order {
  const [count, rate, total] =
    mode === 'profiles'
      ? (['producedProfiles', 'profilesPerPackage', 'producedPackages'] as const)
      : (['producedSheets', 'sheetsPerPallet', 'producedPallets'] as const);
  if (o.useTotalLength) {
    return {
      ...o,
      [count]: [{ value: Math.round(o.totalLengthM ?? 0) }],
      producedItemLength: [{ value: 1000 }],
      [rate]: [{}],
      [total]: [{}],
    } as Order;
  }
  return {
    ...o,
    [count]: (o.sizes ?? []).map((s, sizeIndex) => ({ sizeIndex, value: s?.sheets ?? 0 })),
    [total]: [],
  } as Order;
}

/** The sizes' rows of `fields`, each size's taken from `pick(size)`, kept
 *  parallel (a size's rows padded to the same count in every array). */
function rebuild(fields: readonly Field[], n: number, pick: (s: number) => Order) {
  const out = fields.map(() => [] as ProducedEntry[]);
  for (let s = 0; s < n; s++) {
    const src = pick(s);
    const rows = fields.map((f) =>
      entries(src, f).flatMap((e, p) =>
        tagOf(e, p) === s ? [{ ...(e ?? {}), sizeIndex: s }] : [],
      ),
    );
    const k = Math.max(...rows.map((r) => r.length));
    rows.forEach((r, i) => {
      for (let j = 0; j < k; j++) out[i].push(r[j] ?? { value: undefined, sizeIndex: s });
    });
  }
  return Object.fromEntries(fields.map((f, i) => [f, out[i]])) as Partial<Order>;
}

const START = ['startMode', 'startAt', 'resumeAt'] as const;
const sameStart = (a: Settings, b: Settings) =>
  START.every((k) => (a[k] || undefined) === (b[k] || undefined));
const sameHold = (a: Settings, b: Settings) =>
  JSON.stringify(a.hold ?? null) === JSON.stringify(b.hold ?? null);

/** The start was moved by hand (in the form, since it was given) to a
 *  moment after `now`: the calc waits for it. */
export function startMovedLater(values: Settings, got: Settings, now: number): boolean {
  const at = values.startMode === 'manual' && values.startAt ? new Date(values.startAt).getTime() : NaN;
  return at > now && !sameStart(values, got);
}

/**
 * A tracked calc whose start was moved to later by hand (startMovedLater)
 * hasn't started: what the time since it was computed (`source`, as saved)
 * made by itself is undone. What wasn't changed by hand takes the source's —
 * each size's produced, a total-meters order's batches, the waiting for a
 * pause's end — and the orders the time completed come back, first in the
 * queue (`undone`). What was changed stays. Null: nothing to undo.
 */
export function unstart(
  values: FormValues,
  got: FormValues,
  source: FormValues,
  mode: CalculatorMode,
): Restamped | null {
  const kept = new Set([...got.orders, ...values.orders].map((o) => o.id));
  const back = source.orders.filter((o) => !kept.has(o.id));
  const settings = { ...values.settings, resumeAt: source.settings.resumeAt };
  const r = restamp(values, got, { values: { ...source, settings }, done: [] }, mode);
  const moved = (settings.resumeAt || undefined) !== (values.settings.resumeAt || undefined);
  if (!r && back.length === 0 && !moved) return null;
  const base = r?.values ?? values;
  return {
    values: { ...base, settings, orders: [...back, ...base.orders] },
    done: new Map(),
    undone: new Set(back.map((o) => o.id)),
  };
}

/**
 * A tracked calc open for long keeps the progress it was opened (or last
 * computed) with, while production went on: a later "Calcola" would start
 * from now on that old progress. Before it, what wasn't changed by hand since
 * (`got`: what the form was given) takes where it stands now (`fresh`): each
 * size's produced rows, a total-meters order's batches, an order made by now
 * (all of it, for the completed list), and when it starts (a running pause,
 * the stop until a moment). What was changed — a size's produced, an order's
 * sizes added or removed, a new order — stays as it is. Null: nothing to take.
 */
export function restamp(
  values: FormValues,
  got: FormValues,
  fresh: FreshProgress,
  mode: CalculatorMode,
): Restamped | null {
  const gotById = new Map(got.orders.map((o) => [o.id, o]));
  const freshById = new Map(fresh.values.orders.map((o) => [o.id, o]));
  const doneById = new Map(fresh.done.map((r) => [r.order.id, r]));
  const done = new Map<string, ScheduledOrder>();
  let changed = false;

  const orders = values.orders.map((o) => {
    const before = gotById.get(o.id);
    if (!before || !!o.useTotalLength !== !!before.useTotalLength) return o;
    const row = doneById.get(o.id);
    const now = freshById.get(o.id) ?? (row ? madeOrder(before, mode) : undefined);
    if (!now || !!now.useTotalLength !== !!o.useTotalLength) return o;

    if (o.useTotalLength) {
      const fields = batchFields(mode);
      const mine = batchKey(o, fields);
      if (mine !== batchKey(before, fields) || mine === batchKey(now, fields)) return o;
      changed = true;
      if (row) done.set(o.id, row);
      return { ...o, ...Object.fromEntries(fields.map((f) => [f, now[f]])) } as Order;
    }

    const n = o.sizes?.length ?? 0;
    if (n !== (before.sizes?.length ?? 0) || n !== (now.sizes?.length ?? 0)) return o;
    const fields = sizeFields(mode);
    const take = new Set<number>();
    for (let s = 0; s < n; s++) {
      const mine = sizeKey(o, fields, s);
      if (mine === sizeKey(before, fields, s) && mine !== sizeKey(now, fields, s)) take.add(s);
    }
    if (take.size === 0) return o;
    changed = true;
    if (row) done.set(o.id, row);
    return { ...o, ...rebuild(fields, n, (s) => (take.has(s) ? now : o)) } as Order;
  });

  let settings = values.settings;
  const next = fresh.values.settings;
  if (sameStart(settings, got.settings) && !sameStart(settings, next)) {
    settings = {
      ...settings,
      startMode: next.startMode,
      startAt: next.startAt,
      resumeAt: next.resumeAt,
    };
    changed = true;
  }
  if (sameHold(values.settings, got.settings) && !sameHold(values.settings, next)) {
    settings = { ...settings, hold: next.hold };
    changed = true;
  }

  return changed ? { values: { ...values, settings, orders }, done } : null;
}
