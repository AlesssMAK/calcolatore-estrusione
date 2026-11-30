// The company this device is connected to: its secret code (e.g. K7QM-4XPR),
// typed once in «Collega Azienda» (or swapped for the company's old link, see
// below) and kept here — in the browser and in the installed app alike. It's
// what the server asks for to give the company's catalog, Produzione and
// changes (supabase/sql/2026-11-30-company-code-*.sql); the company's name in
// a link (?company=akra) is only a hint now.

const KEY = 'calc.companyCode';
/** Where the installed app kept the company's name before the codes. */
const LEGACY_KEY = 'calc.installedCompany';

/** The characters a code is made of: no look-alikes 0/O, 1/I/L. */
const CODE_RE = /^[2-9A-HJKMNP-Z]{8}$/;

/** The code in what was typed or pasted ("k7qm 4xpr", "K7QM-4XPR"), or null
 *  when it can't be one. */
export function normalizeCode(text: string): string | null {
  const code = text.toUpperCase().replace(/[^0-9A-Z]/g, '');
  return CODE_RE.test(code) ? code : null;
}

/** "K7QM-4XPR": easier to read out and type. */
export function formatCode(code: string): string {
  return code.length === 8 ? `${code.slice(0, 4)}-${code.slice(4)}` : code;
}

export function loadCompanyCode(): string | null {
  try {
    const code = window.localStorage.getItem(KEY);
    return code && CODE_RE.test(code) ? code : null;
  } catch {
    return null;
  }
}

/** False when it couldn't be kept (private mode). */
export function saveCompanyCode(code: string): boolean {
  try {
    window.localStorage.setItem(KEY, code);
    window.localStorage.removeItem(LEGACY_KEY);
    return true;
  } catch {
    return false;
  }
}

/** «Scollega» / a code that no longer works: the device is on its own again. */
export function clearCompanyCode(): void {
  try {
    window.localStorage.removeItem(KEY);
    window.localStorage.removeItem(LEGACY_KEY);
  } catch {
    /* nothing kept to clear */
  }
}

/** The company's name this device was reached by before the codes — the
 *  link's ?company=, or the one the installed app was connected to. Only to
 *  swap it for the code while the server still allows it. */
export function legacyCompanySlug(): string | null {
  if (typeof window === 'undefined') return null;
  let installed: string | null = null;
  try {
    installed = window.localStorage.getItem(LEGACY_KEY);
  } catch {
    /* none */
  }
  const slug =
    installed ?? new URLSearchParams(window.location.search).get('company');
  return slug && /^[a-z0-9-]+$/.test(slug) ? slug : null;
}

/** A company to load as the app starts: a code, or a link to swap for one. */
export function hasCompanyConnection(): boolean {
  return loadCompanyCode() !== null || legacyCompanySlug() !== null;
}
