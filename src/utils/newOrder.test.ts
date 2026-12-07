import { describe, expect, it } from 'vitest';
import { draftFor, isNewProduct, numText, parseNum } from './newOrder';

describe('newOrder', () => {
  it('parses typed numbers, comma too; none when empty or not a number', () => {
    expect(parseNum('1,5')).toBe(1.5);
    expect(parseNum(' 12 ')).toBe(12);
    expect(parseNum('')).toBeUndefined();
    expect(parseNum('abc')).toBeUndefined();
  });

  it('another product than the block’s is a new block (both named)', () => {
    expect(isNewProduct('PP 3mm', 'pp 3MM ')).toBe(false);
    expect(isNewProduct('PP 3mm', 'PE 5mm')).toBe(true);
    expect(isNewProduct('PP 3mm', '')).toBe(false);
    expect(isNewProduct(undefined, 'PE 5mm')).toBe(false);
    expect(isNewProduct('  ', 'PE 5mm')).toBe(false);
  });

  it('starts from the block: its product, speed, cavity, kind of quantity', () => {
    const d = draftFor({
      n: 2,
      params: { productName: 'PP 3mm', speedMPerMin: 1.8, cavity: 4 },
      useTotalLength: true,
    });
    expect(d).toMatchObject({
      productName: 'PP 3mm',
      orderNumber: '',
      speed: '1.8',
      cavity: '4',
      useTotalLength: true,
      totalLengthM: '',
      stop: '',
    });
    expect(d.sizes).toHaveLength(1);
    expect(numText(undefined)).toBe('');
  });
});
