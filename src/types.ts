import type { PalletRow } from './utils/palletPlan';

export type StartMode = 'now' | 'manual';
export type GapMode = 'continuous' | 'withGaps';
export type CalculatorMode = 'sheets' | 'profiles';

export interface OrderSize {
  sheets?: number;
  length?: number;
  profilesPerPackage?: number;
  /** Stable id of the size (survives reorder / insert / remove within the
   *  order) — what a custom production queue points at. Assigned on creation,
   *  or lazily when a queue is built for sizes that came without one. */
  uid?: string;
  /** Its group in the order card: a frame, for the eye only (no pause, no
   *  effect on the calculation). None = group 0. */
  group?: number;
  /** A stop after this size, before the order's next one (not on its last
   *  size — that's the order's pause): as the order's pause — minutes of
   *  working time or until a moment, a reason. It doesn't split the order nor
   *  its block. */
  gapEnabled?: boolean;
  gapAfterMin?: number;
  gapUntil?: string;
  gapReason?: PauseReasonSnapshot;
  /** Sheets side by side in a row on its pallets (Calcolo Avanzato «Lastre
   *  per Fila»): 2 → what's left over of full pallets goes on them in pairs.
   *  None → the previous size's, else 1. */
  sheetsPerRow?: number;
  /** Its pallets as the order has them («3 × 52 + 3 × 50») — over «Lastre per
   *  Bancale» (utils/palletPlan). */
  palletRows?: PalletRow[];
}

/** One step of a custom production queue: a size of an order (by stable ids),
 *  or a whole order when it has no per-size structure (`sizeUid` absent —
 *  total-meters / single-size orders). */
export interface QueueItem {
  orderId: string;
  sizeUid?: string;
}

export interface ProducedEntry {
  value?: number;
  // Optional tag: which size this entry belongs to (sizes-mode only).
  // Lets a single size accumulate multiple partial-production entries
  // (e.g. day-by-day). When undefined the entry's position in the array
  // is used as the size index (backward compat).
  sizeIndex?: number;
}

/** A pause reason as stored in an order (see Order.gapReason). */
export interface PauseReasonSnapshot {
  id?: string;
  name: string;
  /** PAUSE_COLORS key. */
  color: string;
  /** The reason's fixed duration when picked (null → "Libera"). */
  defaultMin?: number | null;
}

export interface Order {
  id: string;
  productName?: string;
  /** The order's own number, typed by hand (free text). Only shown — the
   *  schedule ignores it, and a new order doesn't inherit it. */
  orderNumber?: string;
  useTotalLength?: boolean;
  totalLengthM?: number;
  sizes?: OrderSize[];
  sheets?: number;
  sheetLengthMm?: number;
  speedMPerMin?: number;
  /**
   * Number of cavities in the extrusion die (profiles-only). Acts as a
   * multiplier on the linear speed: with cavity=4 the line emits 4 profiles
   * simultaneously, so the order finishes 4× faster. Undefined / missing
   * is treated as 1 (no multiplier). Inherits across orders via lastCavity.
   */
  cavity?: number;
  /** Pause after this order (toggled per order). Undefined → legacy global
   *  `settings.gapMode === 'withGaps'` decides (old saved calcs). */
  gapEnabled?: boolean;
  gapAfterMin?: number;
  /** The pause lasts until this moment (ISO) instead of gapAfterMin working
   *  minutes: a stop of days, resuming when picked on the calendar — whatever
   *  the schedule says meanwhile. '' = picked "until" but no moment yet. A
   *  moment the queue only reaches later → no pause (gapPassed on its row). */
  gapUntil?: string;
  /** The company "Causale di Fermo" picked for this pause — a snapshot (name,
   *  colour, its standard duration), so saved / published calcs keep showing
   *  it even if the admin later edits or deletes the reason. None → a plain
   *  pause. */
  gapReason?: PauseReasonSnapshot;
  /** A new order not yet placed in a block (the queue is split into blocks):
   *  shown under them, to drag into one; until then it runs at the end of the
   *  queue. Such orders are always the last ones. */
  unplaced?: boolean;
  /** The titles of its size groups (OrderSize.group), optional, by group:
   *  "g<number>" → title. For the eye only, as the groups. */
  sizeGroupTitles?: Record<string, string>;
  /** How its size groups' frames look — the same for all of them: the
   *  frame's strength (0 light dashed, 1 darker dashed, 2 solid) and its fill
   *  (0 none, 1 pink, 2 amber, 3 green). Tap / hold a frame to change them. */
  sizeGroupStyle?: { border?: number; fill?: number };
  producedProfiles?: ProducedEntry[];
  producedPackages?: ProducedEntry[];
  producedSheets?: ProducedEntry[];
  sheetsPerPallet?: ProducedEntry[];
  producedPallets?: ProducedEntry[];
  producedItemLength?: ProducedEntry[];
  // useTotalLength mode only: per-batch profiles-per-package (parallel array
  // to producedProfiles / producedItemLength). Inherits within and across
  // orders. In sizes-mode the per-size value on OrderSize is used instead.
  profilesPerPackage?: ProducedEntry[];
  /** Opaque Piramide layout (NestingResult) carried with the order to show its
   *  pallet-arrangement schema. Passed through the calculator untouched. */
  piramideSchema?: unknown;
  /** The order's sizes before a Piramide layout replaced them (the automatic
   *  round-trip) — what "Annulla Piramide" restores. Set on the first one. */
  piramideOriginal?: { sizes: OrderSize[] };
}

/** What the calculator form mounts with: a saved state, unsaved work (kept as a
 *  draft until "Calcola"), or a change to recompute + save right away. */
export type FormMountState = 'saved' | 'unsaved' | 'recompute';

export interface ProducedSummary {
  producedProfiles: number;
  producedPackages: number;
  producedFraction: number;
  source: 'profiles' | 'packages';
}

// One weekend day's shift: whether it is worked, and its window. `full24`
// overrides start/end and works the whole day. Hours are in 30-min steps
// (multiples of 0.5), 0–24.
export interface WeekendDay {
  enabled: boolean;
  full24: boolean;
  start: number;
  end: number;
}

// Optional weekend shift. Normally the line runs Mon 06:00 → Sat 06:00 and the
// whole weekend is skipped. When `enabled`, each picked weekend day gets its
// own window (or 24h) that the scheduler and the start-date picker honour.
export interface WeekendWork {
  enabled: boolean;
  sat: WeekendDay;
  sun: WeekendDay;
}

// Full 7-day working schedule (per-company, set in /admin). When present it is
// the source of truth for every day and overrides the Mon–Fri default.
export type WeekdayKey = 'mon' | 'tue' | 'wed' | 'thu' | 'fri' | 'sat' | 'sun';
export type WeekSchedule = Record<WeekdayKey, WeekendDay>;

export interface GlobalSettings {
  startMode: StartMode;
  startAt?: string;
  gapMode: GapMode;
  productName?: string;
  weekend?: WeekendWork;
  /** Minutes of warm-up spent at the start of each working block (line goes
   *  cold during stops). Undefined → 0. */
  warmupMinutes?: number;
  /** Minutes reserved before the end of each working block for shutdown.
   *  Undefined → 0. */
  shutdownMinutes?: number;
  /** "Senza limiti orari": ignore every time restriction (company schedule,
   *  local weekend, buffers) — the line runs 24/7 starting now. Per calc. */
  noLimits?: boolean;
  /** ISO. ▶ «Avvia adesso» while the schedule had the line off or warming
   *  up: it was producing from then on, already warm, and runs on into the
   *  next block (no stop before it). Per calc; kept through edits/advances. */
  lineOnAt?: string;
  /** "Calcolo fisso": a plain static result — reopening it never subtracts the
   *  elapsed time (no advance) and it isn't tracked as in production. Per calc. */
  frozen?: boolean;
  /** Custom production order of the sizes across orders (the rest follows the
   *  form). Sizes stay grouped under their order in form + results; only the
   *  timing follows this sequence. Dropped once it no longer changes anything. */
  queue?: QueueItem[];
  /** ISO time the work left must not start before — set by the advance while a
   *  pause between blocks is running (the block before it is done), so the next
   *  block still waits for the pause's end. Internal, not shown in the form. */
  resumeAt?: string;
  /** The line stopped from `from` until `until` (ISO): "Ferma fino a…" on
   *  the size in production of a tracked calc — what's made by then is kept,
   *  the rest waits until `until` (whatever the schedule says) — or a stop
   *  between sizes running when the calc was brought up to now. Dropped once
   *  it's over. */
  hold?: CalcHold;
}

/** A stop of the whole line (GlobalSettings.hold). */
export interface CalcHold {
  from: string;
  until: string;
  reason?: PauseReasonSnapshot;
}

/** A single continuous production window (used when an order is split across
 *  non-working gaps in the results). */
export interface Segment {
  start: Date;
  end: Date;
  /** Duration of this window, in minutes. */
  minutes: number;
  /** Meters produced in this window (minutes × effective speed). */
  metersM: number;
  /** Sheets/profiles produced in this window (proportional to time; undefined
   *  when the piece count is unknown, e.g. total-meters mode). */
  pieces?: number;
}

/** Snapshot of the effective working schedule + buffers used for a computation.
 *  Stored with a saved calculation so it can be advanced to "now" / recalculated
 *  later without depending on (possibly changed) company settings. */
export interface ScheduleSnapshot {
  weekend?: WeekendWork;
  schedule?: WeekSchedule | null;
  warmupMinutes: number;
  shutdownMinutes: number;
  /** Computed with "Senza limiti orari" → advance it on a 24/7 line too. */
  noLimits?: boolean;
  /** The calc's GlobalSettings.lineOnAt (the line on early), so its progress
   *  counts those hours too. */
  lineOnAt?: string;
}

/** Per-order production progress as of a given instant — used to auto-advance
 *  and calibrate a saved calculation. Counts are cumulative (already-entered
 *  produced + what elapsed since the original start). */
export interface OrderProgress {
  orderId: string;
  /** True when this order is fully produced by the reference instant. */
  done: boolean;
  /** Cumulative pieces produced per size (single element for single-size
   *  orders). Undefined in total-meters mode. */
  producedCountPerSize?: number[];
  /** Cumulative meters produced (total-meters mode only). */
  producedLengthM?: number;
}

export interface ScheduleProgress {
  now: Date;
  orders: OrderProgress[];
}

export interface ScheduledSizeDetail {
  sheets: number;
  length: number;
  metersM: number;
  productionMinutes: number;
  remainingMinutes: number;
  perPackage?: number;
  packages?: number;
  // Profiles mode produced/remaining at this size:
  producedProfiles?: number;
  producedPackages?: number;
  remainingProfiles?: number;
  remainingPackages?: number;
  // Sheets mode produced/remaining at this size:
  sheetsPerPalletAtSize?: number;
  producedSheetsAtSize?: number;
  producedPalletsAtSize?: number;
  remainingSheetsAtSize?: number;
  remainingPalletsAtSize?: number;
  // Per-unit metrics (sheets/profiles per pallet/package).
  // Only set when the rate is known (sheetsPerPallet>0 or profilesPerPackage>0):
  //  - timePerUnitMin: minutes to produce one pallet/package at this size
  //  - totalUnits:    total pallets/packages for this size (ceil sheets/rate)
  timePerUnitMin?: number;
  totalUnits?: number;
  /** Pallets only: the sheets on each, as they come off the line
   *  (utils/palletPlan) — `totalUnits` of them. */
  unitSheets?: number[];
  start: Date;
  end: Date;
  /** The stop after this size (OrderSize.gapEnabled), as the order's pause:
   *  how long and when — or passed (a moment the queue reached later). */
  gapAfterMin?: number;
  gapStart?: Date;
  gapEnd?: Date;
  gapPassed?: boolean;
}

export interface ScheduledOrder {
  order: Order;
  speedMPerMin: number;
  totalLengthM: number;
  productionMinutes: number;
  remainingMinutes: number;
  start: Date;
  end: Date;
  gapAfterMin: number;
  /** When the pause after this order (closing its block) runs — set when
   *  gapAfterMin > 0. It runs on working time, so it can span a stop (a pause
   *  "until" a moment: from the order's end to that moment, wall-clock).
   *  Missing in results computed before it existed. */
  gapStart?: Date;
  gapEnd?: Date;
  /** A pause "until" a moment the queue reached only after it: no pause
   *  (gapAfterMin 0) — the moment is to be looked at again. */
  gapPassed?: boolean;
  packages?: number;
  totalProfiles?: number;
  producedProfiles?: number;
  producedPackages?: number;
  remainingProfiles?: number;
  remainingPackages?: number;
  totalSheets?: number;
  producedSheets?: number;
  producedPallets?: number;
  remainingSheets?: number;
  remainingPallets?: number;
  sheetsPerPallet?: number;
  // useTotalLength mode: meters produced / remaining for the order. In
  // sizes-mode these are derived from totalLengthM × fraction and exposed
  // here too so the UI can show a unified "Metri prodotti / restanti" row.
  producedLengthM?: number;
  remainingLengthM?: number;
  // Per-unit (pallet / package) metrics, populated only for single-size
  // orders where the rate is known. Multi-size orders carry per-size
  // values inside `sizeDetails` instead.
  timePerUnitMin?: number;
  totalUnits?: number;
  /** As ScheduledSizeDetail.unitSheets. */
  unitSheets?: number[];
  sizeDetails?: ScheduledSizeDetail[];
  /** Production windows this order occupied. Length > 1 means a non-working
   *  gap (weekend / off-window) split it into parts. */
  segments?: Segment[];
  /** True when this order was already fully produced as of the advance moment —
   *  shown in the results as a completed row (with its historical times) but
   *  removed from the editable form. */
  completed?: boolean;
  /** (Completed row) ids of the orders that were in its block, itself
   *  included, in queue order — so "Ripristina" puts it back into that block.
   *  Missing on rows completed before it was kept. */
  blockOrderIds?: string[];
}

export interface ScheduleResult {
  rows: ScheduledOrder[];
  startAt: Date;
  endAt: Date;
  totalProductionMinutes: number;
  totalGapMinutes: number;
  totalDurationMinutes: number;
  totalPackages?: number;
  mode: CalculatorMode;
  productName?: string;
  /** The line stopped (GlobalSettings.hold) — while it isn't over. */
  hold?: { start: Date; end: Date; reason?: PauseReasonSnapshot };
  /** When the line stands still between startAt and endAt (nights, weekends,
   *  warm-up / shutdown — not the pauses between orders, part of the work):
   *  when it stops, when it starts again. Absent on results from before. */
  stops?: { start: Date; end: Date }[];
}
