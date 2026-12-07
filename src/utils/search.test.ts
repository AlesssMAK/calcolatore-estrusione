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

describe('the filters (each in its own field)', () => {
  const liscia = {
    id: 'o3',
    orderNumber: '2500',
    productName: 'Liscia',
    sizes: [{ sheets: 10, length: 1000 }],
  };

  it('nothing typed: no query', () => {
    expect(buildQuery('  ', { product: ' ' })).toBeNull();
    expect(buildQuery('', { size: '2500' })).toEqual({ words: [], fields: { size: ['2500'] } });
  });

  it('a number in its field only: the order number is not a size', () => {
    const bySize = buildQuery('', { size: '2500' })!;
    expect(matchOrder(onda, bySize)).toBe(true);
    expect(matchOrder(liscia, bySize)).toBe(false);
    const byNumber = buildQuery('', { orderNumber: '2500' })!;
    expect(matchOrder(onda, byNumber)).toBe(false);
    expect(matchOrder(liscia, byNumber)).toBe(true);
    expect(matchOrder(onda, buildQuery('', { size: '200x2500' })!)).toBe(true);
  });

  it('filters and the main words together', () => {
    const q = buildQuery('2016', { product: 'ond' })!;
    expect(matchOrder(onda, q)).toBe(true);
    expect(matchOrder(onda, buildQuery('2017', { product: 'ond' })!)).toBe(false);
    expect(matchOrder(liscia, buildQuery('', { product: 'ond' })!)).toBe(false);
  });

  it('the calc name: the calc whole, or its orders that match the rest', () => {
    expect(matchCalc('Akra 07.12', [onda, liscia], buildQuery('', { calc: 'akra' })!)).toEqual({
      orders: [],
      byName: true,
    });
    expect(matchCalc('Akra 07.12', [onda, liscia], buildQuery('', { calc: 'akra', product: 'lisc' })!)).toEqual({
      orders: [liscia],
      byName: false,
    });
    expect(matchCalc('Bianca', [onda], buildQuery('onda', { calc: 'akra' })!)).toBeNull();
    // the calc open: its name for the filter, not for the main words
    expect(matchOrder(onda, buildQuery('', { calc: 'akra' })!, 'Akra')).toBe(true);
    expect(matchOrder(onda, buildQuery('akra')!, 'Akra')).toBe(false);
    expect(matchOrder(onda, buildQuery('akra')!, 'Akra', true)).toBe(true);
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
