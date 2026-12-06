import { describe, expect, it } from 'vitest';
import {
  matchCalc,
  matchesAll,
  normalizeText,
  orderHaystack,
  searchWords,
  sizesText,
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
    expect(matchCalc('Akra 07.12', [onda, other], searchWords('onda'))).toEqual(
      {
        orders: [onda],
        byName: false,
      }
    );
  });

  it('its name counts for each order', () => {
    expect(
      matchCalc('Akra 07.12', [onda, other], searchWords('akra liscia'))?.orders
    ).toEqual([other]);
  });

  it('its name alone: the calc, no order shown', () => {
    expect(matchCalc('Akra 07.12', [onda], searchWords('akra'))).toEqual({
      orders: [],
      byName: true,
    });
    expect(matchCalc('Akra 07.12', [], searchWords('akra'))).toEqual({
      orders: [],
      byName: true,
    });
    expect(matchCalc('Akra', [onda], searchWords('bianca'))).toBeNull();
  });
});
