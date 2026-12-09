// Company "Turni": the shifts the line is worked in (06–14, 14–22, 22–06…),
// set in /admin (stored in company_settings.shifts) — the «Grafico» shows a
// shift, two, a day (from the first shift's start) or a week by them.

export interface Shift {
  id: string;
  name: string;
  /** Hours from midnight, in steps of half an hour. An end not after the
   *  start runs over midnight (22 → 6). */
  start: number;
  end: number;
}

export const MAX_SHIFTS = 6;

const HALF = (v: unknown): number | null => {
  const n = Number(v);
  return Number.isFinite(n) ? Math.round(Math.min(24, Math.max(0, n)) * 2) / 2 : null;
};

/** Tolerant parse of the stored list: drops the malformed ones (no hours, a
 *  shift of nothing), names the nameless. */
export function normalizeShifts(raw: unknown): Shift[] {
  if (!Array.isArray(raw)) return [];
  const out: Shift[] = [];
  raw.forEach((v, i) => {
    const p = (v ?? {}) as Record<string, unknown>;
    const start = HALF(p.start);
    const end = HALF(p.end);
    if (start == null || end == null || start % 24 === end % 24) return;
    out.push({
      id: typeof p.id === 'string' && p.id ? p.id : `shift${i + 1}`,
      name: (typeof p.name === 'string' && p.name.trim()) || `Turno ${out.length + 1}`,
      start: start % 24,
      end: end === 24 ? 24 : end,
    });
  });
  return out.slice(0, MAX_SHIFTS);
}

/** How long a shift is (hours). */
export const shiftHours = (s: Pick<Shift, 'start' | 'end'>) =>
  s.end > s.start ? s.end - s.start : s.end + 24 - s.start;

/** «06:00». */
export const fmtHour = (h: number) => {
  const hh = Math.floor(h) % 24;
  return `${String(hh).padStart(2, '0')}:${h - Math.floor(h) >= 0.5 ? '30' : '00'}`;
};

/** «06:00–14:00». */
export const shiftSpan = (s: Pick<Shift, 'start' | 'end'>) => `${fmtHour(s.start)}–${fmtHour(s.end)}`;

/** Ready-made sets the admin starts from. */
export const SHIFT_PRESETS: { key: string; label: string; shifts: Omit<Shift, 'id'>[] }[] = [
  {
    key: '3x8',
    label: '3 × 8 h',
    shifts: [
      { name: 'Turno 1', start: 6, end: 14 },
      { name: 'Turno 2', start: 14, end: 22 },
      { name: 'Turno 3', start: 22, end: 6 },
    ],
  },
  {
    key: '2x12',
    label: '2 × 12 h',
    shifts: [
      { name: 'Turno 1', start: 6, end: 18 },
      { name: 'Turno 2', start: 18, end: 6 },
    ],
  },
  {
    key: '2x8',
    label: '2 × 8 h',
    shifts: [
      { name: 'Turno 1', start: 6, end: 14 },
      { name: 'Turno 2', start: 14, end: 22 },
    ],
  },
];

/** A shift on a day. */
export interface ShiftRun {
  shift: Shift;
  /** Its place in the list. */
  idx: number;
  start: Date;
  end: Date;
}

const at = (day: Date, hours: number) => {
  const d = new Date(day);
  d.setHours(Math.floor(hours), hours % 1 ? 30 : 0, 0, 0);
  return d;
};

/** The shifts run from `from`'s day to `to`'s (those ending after `from`,
 *  starting before `to`), in time order. */
export function shiftRuns(shifts: Shift[], from: Date, to: Date): ShiftRun[] {
  if (shifts.length === 0 || to <= from) return [];
  const day = new Date(from);
  day.setHours(0, 0, 0, 0);
  day.setDate(day.getDate() - 1); // (a night shift from the day before)
  const out: ShiftRun[] = [];
  while (day < to) {
    shifts.forEach((shift, idx) => {
      const start = at(day, shift.start);
      // (on the clock, a day with the hour changed too)
      const next = new Date(day);
      next.setDate(next.getDate() + 1);
      const end = shift.end > shift.start && shift.end < 24 ? at(day, shift.end) : at(next, shift.end % 24);
      if (end > from && start < to) out.push({ shift, idx, start, end });
    });
    day.setDate(day.getDate() + 1);
  }
  return out.sort((a, b) => a.start.getTime() - b.start.getTime() || a.idx - b.idx);
}

/** When a working day starts (hours): the first shift's start (else midnight). */
export const dayStartHour = (shifts: Shift[]) => shifts[0]?.start ?? 0;
