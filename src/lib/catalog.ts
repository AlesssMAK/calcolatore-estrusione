import { supabase } from './supabase';
import type { WeekendDay, WeekdayKey, WeekSchedule } from '../types';
import { normalizePauseReasons, type PauseReason } from './pauseReasons';
import { normalizeMarkings, type Marking } from './markings';
import { normalizeShifts, type Shift } from './shifts';
export type { WeekdayKey, WeekSchedule } from '../types';

export interface Company {
  id: string;
  /** Its name in links (?company=…): a hint, it opens nothing by itself. */
  slug: string;
  name: string;
  /** The code this device is connected with (lib/companyCode). */
  code: string;
}

export type CalcModes = 'sheets' | 'profiles' | 'both';
export const WEEKDAY_KEYS: WeekdayKey[] = [
  'mon',
  'tue',
  'wed',
  'thu',
  'fri',
  'sat',
  'sun',
];

/** Per-company settings, configured in /admin and consumed by the calculator
 *  of a device connected to the company (lib/companyCode). */
export interface CompanySettings {
  /** Which calculator tabs to show. */
  modes: CalcModes;
  /** Show the Piramide (nesting) page + footer link. */
  showPiramide: boolean;
  /** Show the "Marcatura QR" page (the marker's text as a QR code) + link. */
  showMarcatura: boolean;
  /** Per-day working hours (7 days). null → app default (Mon–Fri 24h). */
  schedule: WeekSchedule | null;
  /** Warm-up / shutdown buffers (minutes) applied at each working-block start /
   *  end. */
  warmupMinutes: number;
  shutdownMinutes: number;
  /** Saved-calculations history: cap on stored entries and how many days they
   *  are kept before being dropped. */
  maxSavedResults: number;
  savedRetentionDays: number;
  /** Cap on how many results the company can have published to its shared list
   *  at once (0 = disabled). */
  maxCompanyShared: number;
  /** How many days a finished company calc stays in Completati (after its
   *  end). At most 90: the database drops a published calc 90 days after its
   *  last change anyway. */
  completedRetentionDays: number;
  /** "Causali di Fermo": named pauses picked between orders. */
  pauseReasons: PauseReason[];
  /** The standard markings offered on the Marcatura page. */
  markings: Marking[];
  /** "Turni": the shifts the line is worked in (the «Grafico» by shifts). */
  shifts: Shift[];
}

export const DEFAULT_COMPANY_SETTINGS: CompanySettings = {
  modes: 'both',
  // Piramide is off by default (removed from the base project); a company
  // opts in via the admin checkbox.
  showPiramide: false,
  showMarcatura: false,
  schedule: null,
  warmupMinutes: 240,
  shutdownMinutes: 60,
  maxSavedResults: 10,
  savedRetentionDays: 5,
  maxCompanyShared: 10,
  completedRetentionDays: 90,
  pauseReasons: [],
  markings: [],
  shifts: [],
};

function parseDay(raw: unknown): WeekendDay {
  const p = (raw ?? {}) as Partial<WeekendDay>;
  const half = (v: unknown, d: number) =>
    Number.isFinite(v)
      ? Math.min(24, Math.max(0, Math.round(Number(v) * 2) / 2))
      : d;
  return {
    enabled: typeof p.enabled === 'boolean' ? p.enabled : true,
    full24: !!p.full24,
    start: half(p.start, 6),
    end: half(p.end, 22),
  };
}

/** Tolerant parse of the stored JSON into CompanySettings (defaults on gaps). */
export function normalizeCompanySettings(raw: unknown): CompanySettings {
  const p = (raw ?? {}) as Record<string, unknown>;
  const modes: CalcModes =
    p.modes === 'sheets' || p.modes === 'profiles' ? p.modes : 'both';
  const showPiramide = p.showPiramide === true; // default false (opt-in)
  const showMarcatura = p.showMarcatura === true; // likewise
  let schedule: WeekSchedule | null = null;
  if (p.schedule && typeof p.schedule === 'object') {
    const src = p.schedule as Record<string, unknown>;
    schedule = Object.fromEntries(
      WEEKDAY_KEYS.map((k) => [k, parseDay(src[k])]),
    ) as WeekSchedule;
  }
  const num = (v: unknown, d: number) =>
    Number.isFinite(v) ? Math.min(1440, Math.max(0, Number(v))) : d;
  const intIn = (v: unknown, d: number, lo: number, hi: number) =>
    Number.isFinite(v) ? Math.min(hi, Math.max(lo, Math.round(Number(v)))) : d;
  return {
    modes,
    showPiramide,
    showMarcatura,
    schedule,
    warmupMinutes: num(p.warmupMinutes, 240),
    shutdownMinutes: num(p.shutdownMinutes, 60),
    maxSavedResults: intIn(p.maxSavedResults, 10, 1, 100),
    savedRetentionDays: intIn(p.savedRetentionDays, 5, 1, 365),
    maxCompanyShared: intIn(p.maxCompanyShared, 10, 0, 100),
    completedRetentionDays: intIn(p.completedRetentionDays, 90, 1, 90),
    pauseReasons: normalizePauseReasons(p.pauseReasons),
    markings: normalizeMarkings(p.markings),
    shifts: normalizeShifts(p.shifts),
  };
}

export interface CatalogProduct {
  id: string;
  name: string;
  category: 'sheets' | 'profiles';
  speed_m_per_min: number;
  /** Multi-cavity die count (profiles only). Optional; null in older
   *  catalogs and treated as 1 by the calculator. */
  cavity: number | null;
}

/** Natural sort: "U4" < "U6" < "U10" < "U16" instead of ASCII "U10" < "U16" < "U4". */
export function sortProductsNaturally(items: CatalogProduct[]): CatalogProduct[] {
  const collator = new Intl.Collator(undefined, {
    numeric: true,
    sensitivity: 'base',
  });
  return [...items].sort((a, b) => {
    // Keep category groups (sheets first, then profiles) and natural-sort
    // within each group.
    if (a.category !== b.category) {
      return a.category === 'sheets' ? -1 : 1;
    }
    return collator.compare(a.name, b.name);
  });
}

/** What the calculator loads for the company this device is connected to. */
export interface CompanyCatalog {
  company: Company;
  products: CatalogProduct[];
  settings: CompanySettings;
}

/** The answer of the server about a code: the company, a code that opens
 *  nothing (wrong, or changed with «Nuovo Codice»), or no answer (offline). */
export type CodeLookup =
  | { found: CompanyCatalog }
  | { found: null; reason: 'invalid' | 'error' };

/** The company a code opens, with its products and settings (one call:
 *  company_by_code — the tables themselves aren't readable from the browser). */
export async function fetchCompanyByCode(code: string): Promise<CodeLookup> {
  if (!supabase) return { found: null, reason: 'error' };
  const { data, error } = await supabase.rpc('company_by_code', { p_code: code });
  if (error) {
    console.error('[catalog] company_by_code failed', error);
    return { found: null, reason: 'error' };
  }
  const row = data as {
    company?: { id: string; slug: string; name: string };
    products?: CatalogProduct[];
    settings?: unknown;
  } | null;
  if (!row?.company) return { found: null, reason: 'invalid' };
  return {
    found: {
      company: { ...row.company, code },
      // Natural order (U4 < U10), which the database's own doesn't give.
      products: sortProductsNaturally(Array.isArray(row.products) ? row.products : []),
      settings: normalizeCompanySettings(row.settings),
    },
  };
}

/** While the old links still work (step 1 of the codes): the code of the
 *  company a device reached by its link — null once that's over (the server
 *  no longer has company_code_for_slug) or for an unknown name, 'error' when
 *  there was no answer. */
export async function codeForSlug(slug: string): Promise<string | null | 'error'> {
  if (!supabase) return 'error';
  const { data, error } = await supabase.rpc('company_code_for_slug', { p_slug: slug });
  if (error) return error.code === 'PGRST202' ? null : 'error';
  return typeof data === 'string' && data ? data : null;
}

/** The admin's company code (admin page; the database shows it only to the
 *  company's admin and the super-admin). Null when it can't be read. */
export async function fetchCompanyCode(companyId: string): Promise<string | null> {
  if (!supabase) return null;
  const { data, error } = await supabase
    .from('company_codes')
    .select('code')
    .eq('company_id', companyId)
    .maybeSingle();
  if (error || !data) return null;
  return (data as { code: string }).code;
}

/** «Nuovo Codice»: the new code, or null when it wasn't changed. Every device
 *  connected with the old one has to be connected again. */
export async function regenerateCompanyCode(companyId: string): Promise<string | null> {
  if (!supabase) return null;
  const { data, error } = await supabase.rpc('regenerate_company_code', {
    p_company: companyId,
  });
  if (error || typeof data !== 'string') return null;
  return data;
}

export async function fetchCompanySettings(
  companyId: string,
): Promise<CompanySettings> {
  if (!supabase) return { ...DEFAULT_COMPANY_SETTINGS };
  const { data, error } = await supabase
    .from('company_settings')
    .select('settings')
    .eq('company_id', companyId)
    .maybeSingle();
  if (error) {
    console.error('[catalog] fetchCompanySettings failed', error);
    return { ...DEFAULT_COMPANY_SETTINGS };
  }
  if (!data) return { ...DEFAULT_COMPANY_SETTINGS };
  return normalizeCompanySettings((data as { settings: unknown }).settings);
}

export async function saveCompanySettings(
  companyId: string,
  settings: CompanySettings,
): Promise<{ error: string | null }> {
  if (!supabase) return { error: 'Supabase non disponibile' };
  const { error } = await supabase
    .from('company_settings')
    .upsert(
      { company_id: companyId, settings },
      { onConflict: 'company_id' },
    );
  return { error: error ? error.message : null };
}

/** Read → patch → write, so saving one part (e.g. the pause reasons) never
 *  overwrites the rest with defaults when the page's copy is stale or failed to
 *  load. `patch` may be built from the freshly read settings. Resolves to the
 *  saved settings. */
export async function patchCompanySettings(
  companyId: string,
  patch:
    | Partial<CompanySettings>
    | ((current: CompanySettings) => Partial<CompanySettings>),
): Promise<{ settings: CompanySettings | null; error: string | null }> {
  if (!supabase) return { settings: null, error: 'Supabase non disponibile' };
  const { data, error } = await supabase
    .from('company_settings')
    .select('settings')
    .eq('company_id', companyId)
    .maybeSingle();
  if (error) return { settings: null, error: error.message };
  const current = normalizeCompanySettings(
    (data as { settings: unknown } | null)?.settings,
  );
  const next = {
    ...current,
    ...(typeof patch === 'function' ? patch(current) : patch),
  };
  const { error: saveErr } = await saveCompanySettings(companyId, next);
  return saveErr ? { settings: null, error: saveErr } : { settings: next, error: null };
}
