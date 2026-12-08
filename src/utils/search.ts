// «Cerca»: what a calc and its orders are found by — the order number, the
// product, the sizes, the calc's name — matched by every word typed, anywhere
// in it, case and accents ignored; or only the order numbers, or only the
// products (the two buttons by the field).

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

/** Where it looks: everywhere (an order's number, product and sizes — a calc
 *  found among others by its name too), only the order numbers, or only the
 *  products. */
export type SearchMode = 'all' | 'orderNumber' | 'product';

/** What's looked for, and where. */
export interface SearchQuery {
  mode: SearchMode;
  words: string[];
  /** A product picked from the list: that one only, not every name holding
   *  its words ("Onda", not "Onda Plus"). */
  exact?: string;
}

/** The query from what's typed; null: nothing typed. `products`: the list —
 *  a name of it typed whole (or picked) is that product only. */
export function buildQuery(
  text: string,
  mode: SearchMode = 'all',
  products: string[] = []
): SearchQuery | null {
  const words = searchWords(text);
  if (words.length === 0) return null;
  const exact = mode === 'product' && products.some(p => sameName(p, text));
  return exact ? { mode, words, exact: text } : { mode, words };
}

/**
 * An order matches: every word in its number / its product (the mode's), or
 * anywhere in it — and in the name of its calc `calcName` too, with
 * `nameInWords` (a calc found among others, not the one open).
 */
export function matchOrder(
  o: SearchableOrder,
  q: SearchQuery,
  calcName = '',
  nameInWords = false
): boolean {
  if (q.mode === 'orderNumber') {
    return matchesAll(normalizeText(o.orderNumber ?? ''), q.words);
  }
  if (q.mode === 'product') {
    return q.exact
      ? sameName(o.productName ?? '', q.exact)
      : matchesAll(normalizeText(o.productName ?? ''), q.words);
  }
  const name = nameInWords ? normalizeText(calcName) : '';
  return matchesAll(`${name} ${orderHaystack(o)}`, q.words);
}

/** How a calc matches: by its name alone (all of it — no order shown), or by
 *  the orders that match (its name counting for each of them). Null: no match. */
export function matchCalc<T extends SearchableOrder>(
  label: string,
  orders: T[],
  q: SearchQuery
): { orders: T[]; byName: boolean } | null {
  if (q.mode === 'all' && matchesAll(normalizeText(label), q.words)) {
    return { orders: [], byName: true };
  }
  const hits = orders.filter(o => matchOrder(o, q, label, true));
  return hits.length > 0 ? { orders: hits, byName: false } : null;
}

// A space next to "×": left out (once), so a size typed "200x2500" is found
// in "200 × 2500".
const byTimes = (text: string, at: number, end: number) =>
  text.slice(0, at).trimEnd().endsWith('×') ||
  text.slice(end).trimStart().startsWith('×');

/** The text as searched — as it is, and with the spaces by "×" left out —
 *  each of its letters pointing back to where it stands. */
function searchedForms(text: string) {
  return [false, true].map(tight => {
    let norm = '';
    const from: number[] = [];
    const to: number[] = [];
    let at = 0;
    for (const ch of text) {
      const end = at + ch.length;
      if (!(tight && /\s/.test(ch) && byTimes(text, at, end))) {
        const n = normalizeText(ch);
        for (let k = 0; k < n.length; k++) {
          norm += n[k];
          from.push(at);
          to.push(end);
        }
      }
      at = end;
    }
    return { norm, from, to };
  });
}

/**
 * Where the words stand in `text` as shown — what to mark: [start, end)
 * ranges, in order, those touching or a space apart joined. Case, accents and
 * "×" aside, as the search reads it. All the words together where they are
 * ("50 x 2000": that size, not each "x" and "50" about), else each of them.
 */
export function matchRanges(text: string, words: string[]): [number, number][] {
  if (!text || words.length === 0) return [];
  const forms = searchedForms(text);
  const find = (w: string) =>
    forms.flatMap(({ norm, from, to }) => {
      const out: [number, number][] = [];
      for (let k = norm.indexOf(w); w && k >= 0; k = norm.indexOf(w, k + 1)) {
        out.push([from[k], to[k + w.length - 1]]);
      }
      return out;
    });
  const phrase = words.join(' ');
  let ranges =
    words.length > 1
      ? [...find(phrase), ...find(phrase.replace(/(\d) ?x ?(?=\d)/g, '$1x'))]
      : [];
  if (ranges.length === 0) ranges = words.flatMap(find);
  ranges.sort((x, y) => x[0] - y[0] || x[1] - y[1]);
  const joined: [number, number][] = [];
  for (const [start, end] of ranges) {
    const last = joined[joined.length - 1];
    if (last && text.slice(last[1], start).trim() === '') {
      last[1] = Math.max(last[1], end);
    } else joined.push([start, end]);
  }
  return joined;
}

/** The products «Cerca › Prodotto» lists: every name once (case, accents and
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
