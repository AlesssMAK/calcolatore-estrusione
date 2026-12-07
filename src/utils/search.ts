// «Cerca» (the row of Lastre / Profili): what a calc and its orders are found
// by — the order number, the product, the sizes, the calc's name — matched by
// every word typed, anywhere in it, case and accents ignored; or, with the
// «Filtri», each in its own field.

/** Lowercase, no accents, "×" as "x": what's typed and what's searched alike. */
export function normalizeText(text: string): string {
  return text
    .toLowerCase()
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .replace(/×/g, 'x');
}

/** The words typed (nothing: nothing to look for). */
export function searchWords(query: string): string[] {
  return normalizeText(query).split(/\s+/).filter(Boolean);
}

/** Every word somewhere in it. */
export function matchesAll(haystack: string, words: string[]): boolean {
  return words.length > 0 && words.every(w => haystack.includes(w));
}

/** An order as the form, Salvati and Produzione keep it. */
export interface SearchableOrder {
  id?: string;
  orderNumber?: string;
  productName?: string;
  sizes?: { sheets?: number; length?: number }[];
  /** (an order of one size, kept the older way) */
  sheets?: number;
  sheetLengthMm?: number;
  useTotalLength?: boolean;
  totalLengthM?: number;
}

/** "300 × 2500, 50 × 2000" (or "1200 m" for a total-meters order). */
export function sizesText(o: SearchableOrder): string {
  if (o.useTotalLength) return o.totalLengthM ? `${o.totalLengthM} m` : '';
  const sizes =
    o.sizes && o.sizes.length > 0
      ? o.sizes
      : o.sheets || o.sheetLengthMm
        ? [{ sheets: o.sheets, length: o.sheetLengthMm }]
        : [];
  return sizes
    .filter(s => s.sheets || s.length)
    .map(s => `${s.sheets ?? '—'} × ${s.length ?? '—'}`)
    .join(', ');
}

/** What an order is found by: its number, product and sizes — each size also
 *  as "300x2500" (typed without spaces). */
export function orderHaystack(o: SearchableOrder): string {
  const sizes = sizesText(o);
  return normalizeText(
    [
      o.orderNumber ?? '',
      o.productName ?? '',
      sizes,
      sizes.replace(/ × /g, 'x'),
    ].join(' ')
  );
}

/** The fields a search can be narrowed to («Filtri»): each looks only at its
 *  own — an order's number, its product, its sizes, the calc's name. */
export type SearchField = 'orderNumber' | 'product' | 'size' | 'calc';
export const SEARCH_FIELDS: SearchField[] = ['orderNumber', 'product', 'size', 'calc'];

/** What's looked for: the words of the main field (anywhere), and each
 *  field's own words (all of them in that field). */
export interface SearchQuery {
  words: string[];
  fields: Partial<Record<SearchField, string[]>>;
}

/** The query from the main field and the filters; null: nothing typed. */
export function buildQuery(
  text: string,
  fields: Partial<Record<SearchField, string>> = {}
): SearchQuery | null {
  const own: SearchQuery['fields'] = {};
  for (const k of SEARCH_FIELDS) {
    const w = searchWords(fields[k] ?? '');
    if (w.length > 0) own[k] = w;
  }
  const words = searchWords(text);
  return words.length > 0 || Object.keys(own).length > 0
    ? { words, fields: own }
    : null;
}

/** Every word in it — none asked: anything goes. */
const holds = (haystack: string, words: string[] | undefined) =>
  !words || words.every(w => haystack.includes(w));

const sizesHaystack = (o: SearchableOrder) => {
  const sizes = sizesText(o);
  return normalizeText(`${sizes} ${sizes.replace(/ × /g, 'x')}`);
};

/**
 * An order of the calc named `calcName` matches: each filter in its own field,
 * the main words anywhere in the order — and in the calc's name too, with
 * `nameInWords` (a calc found among others, not the one open).
 */
export function matchOrder(
  o: SearchableOrder,
  q: SearchQuery,
  calcName = '',
  nameInWords = false
): boolean {
  const name = normalizeText(calcName);
  return (
    holds(name, q.fields.calc) &&
    holds(normalizeText(o.orderNumber ?? ''), q.fields.orderNumber) &&
    holds(normalizeText(o.productName ?? ''), q.fields.product) &&
    holds(sizesHaystack(o), q.fields.size) &&
    (q.words.length === 0 ||
      holds(`${nameInWords ? name : ''} ${orderHaystack(o)}`, q.words))
  );
}

/** How a calc matches: by its name alone (all of it — no order shown), or by
 *  the orders that match (its name counting for each of them). Null: no match. */
export function matchCalc<T extends SearchableOrder>(
  label: string,
  orders: T[],
  q: SearchQuery
): { orders: T[]; byName: boolean } | null {
  const name = normalizeText(label);
  if (!holds(name, q.fields.calc)) return null;
  const byOrder = q.fields.orderNumber || q.fields.product || q.fields.size;
  if (!byOrder && (q.words.length === 0 || matchesAll(name, q.words))) {
    return { orders: [], byName: true };
  }
  const hits = orders.filter(o => matchOrder(o, q, label, true));
  return hits.length > 0 ? { orders: hits, byName: false } : null;
}

/** The products «Filtri › Prodotto» lists: every name once (case, accents and
 *  spaces aside), in alphabetical order. */
export function productOptions(names: (string | null | undefined)[]): string[] {
  const seen = new Map<string, string>();
  for (const n of names) {
    const name = n?.trim().replace(/\s+/g, ' ');
    if (!name) continue;
    const key = normalizeText(name);
    if (!seen.has(key)) seen.set(key, name);
  }
  return [...seen.values()].sort((a, b) =>
    a.localeCompare(b, undefined, { numeric: true, sensitivity: 'base' })
  );
}

/** The ones holding every word typed — all of them when nothing is typed, or
 *  when it's one of them exactly (just picked: the others a tap away). */
export function filterOptions(options: string[], typed: string): string[] {
  const words = searchWords(typed);
  if (words.length === 0) return options;
  const exact = words.join(' ');
  if (options.some(o => searchWords(o).join(' ') === exact)) return options;
  return options.filter(o => matchesAll(normalizeText(o), words));
}

/** The same name, case, accents and spaces aside. */
export function sameName(a: string, b: string): boolean {
  return searchWords(a).join(' ') === searchWords(b).join(' ');
}
