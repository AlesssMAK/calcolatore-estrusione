import { describe, expect, it } from 'vitest';
import {
  buildQuery,
  matchCalc,
  matchOrder,
  matchesAll,
  normalizeText,
  orderHaystack,
  searchWords,
  sizesText,
  productOptions,
  filterOptions,
  matchRanges,
  sameName,
} from './search';

const onda = {
  id: 'o1',
  orderNumber: 'Ord. 2016',
  productName: 'Onda',
  sizes: [
    { sheets: 200, length: 2500 },
    { sheets: 50, length: 2000 },
  ],
};

describe('what is typed', () => {
  it('ignores case, accents and the × sign', () => {
    expect(normalizeText('Però 300×2500')).toBe('pero 300x2500');
    expect(searchWords('  ONDA   2500 ')).toEqual(['onda', '2500']);
    expect(searchWords('   ')).toEqual([]);
  });

  it('every word, anywhere', () => {
    expect(matchesAll('ord. 2016 onda', ['onda', '2016'])).toBe(true);
    expect(matchesAll('ord. 2016 onda', ['onda', '2017'])).toBe(false);
    expect(matchesAll('anything', [])).toBe(false);
  });
});

describe('an order', () => {
  it('is found by its number, product and sizes, with or without spaces', () => {
    const hay = orderHaystack(onda);
    for (const q of [
      '2016',
      'ond',
      '2500',
      '200 x 2500',
      '200x2500',
      '50×2000',
    ]) {
      expect(matchesAll(hay, searchWords(q))).toBe(true);
    }
    expect(matchesAll(hay, searchWords('3000'))).toBe(false);
  });

  it('shows its sizes', () => {
    expect(sizesText(onda)).toBe('200 × 2500, 50 × 2000');
    expect(sizesText({ sheets: 10, sheetLengthMm: 1250 })).toBe('10 × 1250');
    expect(sizesText({ useTotalLength: true, totalLengthM: 1200 })).toBe(
      '1200 m'
    );
    expect(sizesText({ sizes: [{ length: 900 }] })).toBe('— × 900');
  });
});

describe('a calc', () => {
  const other = {
    id: 'o2',
    orderNumber: '2017',
    productName: 'Liscia',
    sizes: [],
  };

  it('its matching orders', () => {
    expect(matchCalc('Akra 07.12', [onda, other], buildQuery('onda')!)).toEqual(
      {
        orders: [onda],
        byName: false,
      }
    );
  });

  it('its name counts for each order', () => {
    expect(
      matchCalc('Akra 07.12', [onda, other], buildQuery('akra liscia')!)?.orders
    ).toEqual([other]);
  });

  it('its name alone: the calc, no order shown', () => {
    expect(matchCalc('Akra 07.12', [onda], buildQuery('akra')!)).toEqual({
      orders: [],
      byName: true,
    });
    expect(matchCalc('Akra 07.12', [], buildQuery('akra')!)).toEqual({
      orders: [],
      byName: true,
    });
    expect(matchCalc('Akra', [onda], buildQuery('bianca')!)).toBeNull();
  });
});

describe('only the order numbers, or only the products', () => {
  const liscia = {
    id: 'o3',
    orderNumber: '2500',
    productName: 'Liscia',
    sizes: [{ sheets: 10, length: 1000 }],
  };
  const ondaPlus = { id: 'o4', orderNumber: '7', productName: 'Onda Plus' };

  it('nothing typed: no query', () => {
    expect(buildQuery('  ')).toBeNull();
    expect(buildQuery('', 'product', ['Onda'])).toBeNull();
    expect(buildQuery('2500', 'orderNumber')).toEqual({
      mode: 'orderNumber',
      words: ['2500'],
    });
  });

  it('a number among the order numbers only: not a size', () => {
    const everywhere = buildQuery('2500')!;
    expect(matchOrder(onda, everywhere)).toBe(true);
    expect(matchOrder(liscia, everywhere)).toBe(true);
    const byNumber = buildQuery('2500', 'orderNumber')!;
    expect(matchOrder(onda, byNumber)).toBe(false);
    expect(matchOrder(liscia, byNumber)).toBe(true);
  });

  it('a product: its words in the name, or the one picked only', () => {
    expect(matchOrder(onda, buildQuery('ond', 'product')!)).toBe(true);
    expect(matchOrder(onda, buildQuery('2016', 'product')!)).toBe(false);
    const typed = buildQuery('onda', 'product')!;
    expect(matchOrder(ondaPlus, typed)).toBe(true);
    const picked = buildQuery('Onda', 'product', ['Onda', 'Onda Plus'])!;
    expect(picked.exact).toBe('Onda');
    expect(matchOrder(onda, picked)).toBe(true);
    expect(matchOrder(ondaPlus, picked)).toBe(false);
  });

  it('a calc: by its name only when looking everywhere', () => {
    expect(matchCalc('Akra 2500', [onda, liscia], buildQuery('2500')!)).toEqual({
      orders: [],
      byName: true,
    });
    expect(
      matchCalc('Akra 2500', [onda, liscia], buildQuery('2500', 'orderNumber')!)
    ).toEqual({ orders: [liscia], byName: false });
    expect(matchCalc('Onda', [liscia], buildQuery('onda', 'product')!)).toBeNull();
    // the calc open: its name is not searched in
    expect(matchOrder(onda, buildQuery('akra')!, 'Akra')).toBe(false);
    expect(matchOrder(onda, buildQuery('akra')!, 'Akra', true)).toBe(true);
    expect(matchOrder(onda, buildQuery('akra', 'product')!, 'Akra', true)).toBe(
      false
    );
  });
});

describe('what to mark in a card', () => {
  const marked = (text: string, q: string) =>
    matchRanges(text, searchWords(q)).map(([s, e]) => text.slice(s, e));

  it('every word, where it stands, case and accents aside', () => {
    expect(marked('Ord. 2016', '2016')).toEqual(['2016']);
    expect(marked('Però Onda', 'pero onda')).toEqual(['Però Onda']);
    expect(marked('Onda · Onda Plus', 'ONDA')).toEqual(['Onda', 'Onda']);
    expect(marked('Liscia', 'onda')).toEqual([]);
    expect(marked('Liscia', '')).toEqual([]);
  });

  it('a size typed with or without spaces', () => {
    const sizes = '200 × 2500, 50 × 2000';
    expect(marked(sizes, '200x2500')).toEqual(['200 × 2500']);
    expect(marked(sizes, '50 x 2000')).toEqual(['50 × 2000']);
    expect(marked(sizes, '×2000')).toEqual(['× 2000']);
    expect(marked(sizes, '2500')).toEqual(['2500']);
  });

  it('words that overlap or touch: one mark', () => {
    expect(marked('Ord. 2016', '201 016')).toEqual(['2016']);
    expect(matchRanges('Ord. 2016', ['ord', '2016'])).toEqual([[0, 3], [5, 9]]);
  });
});

describe('product options', () => {
  it('every name once, in alphabetical order', () => {
    expect(
      productOptions(['Onda', ' onda ', 'Akra  10', undefined, '', 'Akra 2', 'Città', 'citta'])
    ).toEqual(['Akra 2', 'Akra 10', 'Città', 'Onda']);
  });

  it('the ones holding what is typed; all once one is picked', () => {
    const all = ['Akra 2', 'Akra 10', 'Onda Plus', 'Onda'];
    expect(filterOptions(all, '')).toEqual(all);
    expect(filterOptions(all, 'plus ond')).toEqual(['Onda Plus']);
    expect(filterOptions(all, 'onda')).toEqual(all);
    expect(filterOptions(all, 'ond')).toEqual(['Onda Plus', 'Onda']);
    expect(filterOptions(all, 'zeta')).toEqual([]);
  });

  it('the same name, case and spaces aside', () => {
    expect(sameName(' Onda  Plus', 'onda plus')).toBe(true);
    expect(sameName('Onda', 'Onda Plus')).toBe(false);
  });
});
