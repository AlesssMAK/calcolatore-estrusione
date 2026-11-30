import { beforeEach, describe, expect, it } from 'vitest';
import {
  clearCompanyCode,
  formatCode,
  hasCompanyConnection,
  legacyCompanySlug,
  loadCompanyCode,
  normalizeCode,
  saveCompanyCode,
} from './companyCode';

function address(url: string) {
  window.history.replaceState(null, '', url);
}

beforeEach(() => {
  localStorage.clear();
  address('/');
});

describe('a code typed or pasted', () => {
  it.each([
    ['K7QM-4XPR', 'K7QM4XPR'],
    ['k7qm4xpr', 'K7QM4XPR'],
    ['  K7QM 4XPR \n', 'K7QM4XPR'],
    ['k7qm–4xpr', 'K7QM4XPR'],
  ])('%s', (text, code) => {
    expect(normalizeCode(text)).toBe(code);
  });

  it.each([
    '',
    'K7QM-4XP',
    'K7QM-4XPRS',
    'O7QM-4XPR',
    '17QM-4XPR',
    'akra-plast',
  ])('no code in "%s"', text => {
    expect(normalizeCode(text)).toBeNull();
  });

  it('is shown in two halves', () => {
    expect(formatCode('K7QM4XPR')).toBe('K7QM-4XPR');
  });
});

describe('the device’s company', () => {
  it('is its code, kept until «Scollega»', () => {
    expect(loadCompanyCode()).toBeNull();
    expect(hasCompanyConnection()).toBe(false);
    expect(saveCompanyCode('K7QM4XPR')).toBe(true);
    expect(loadCompanyCode()).toBe('K7QM4XPR');
    expect(hasCompanyConnection()).toBe(true);
    clearCompanyCode();
    expect(loadCompanyCode()).toBeNull();
  });

  it('something else kept there is no code', () => {
    localStorage.setItem('calc.companyCode', 'akra-plast');
    expect(loadCompanyCode()).toBeNull();
  });
});

describe('the company’s old link (to swap for the code)', () => {
  it('from the address', () => {
    expect(legacyCompanySlug()).toBeNull();
    address('/?company=akra-plast');
    expect(legacyCompanySlug()).toBe('akra-plast');
    expect(hasCompanyConnection()).toBe(true);
  });

  it('or the installed app’s, first', () => {
    localStorage.setItem('calc.installedCompany', 'bianca');
    address('/?company=akra-plast');
    expect(legacyCompanySlug()).toBe('bianca');
  });

  it('gone once the code is kept', () => {
    localStorage.setItem('calc.installedCompany', 'bianca');
    saveCompanyCode('K7QM4XPR');
    expect(localStorage.getItem('calc.installedCompany')).toBeNull();
  });

  it('a name that is no slug is ignored', () => {
    address('/?company=%3Cb%3E');
    expect(legacyCompanySlug()).toBeNull();
  });
});
