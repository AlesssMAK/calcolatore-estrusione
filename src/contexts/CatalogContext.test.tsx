import { render, screen, waitFor } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import {
  codeForSlug,
  DEFAULT_COMPANY_SETTINGS,
  fetchCompanyByCode,
  type CodeLookup,
} from '../lib/catalog';
import { CatalogProvider, useCatalog } from './CatalogContext';

vi.mock('../lib/catalog', async importActual => ({
  ...(await importActual<typeof import('../lib/catalog')>()),
  fetchCompanyByCode: vi.fn(),
  codeForSlug: vi.fn(),
}));
const byCode = vi.mocked(fetchCompanyByCode);
const swap = vi.mocked(codeForSlug);

const KEY = 'calc.companyCode';
const akra = (code: string): CodeLookup => ({
  found: {
    company: { id: 'c1', slug: 'akra-plast', name: 'Akraplast', code },
    products: [],
    settings: { ...DEFAULT_COMPANY_SETTINGS, showMarcatura: true },
  },
});

function Probe() {
  const { company, loading, error, settings } = useCatalog();
  return (
    <p data-testid="state">
      {loading
        ? 'loading'
        : company
          ? `${company.name}:${settings.showMarcatura}`
          : `none:${error}`}
    </p>
  );
}
async function start() {
  render(
    <CatalogProvider>
      <Probe />
    </CatalogProvider>
  );
  await waitFor(() =>
    expect(screen.getByTestId('state')).not.toHaveTextContent('loading')
  );
  return screen.getByTestId('state').textContent;
}

describe('the company of this device', () => {
  beforeEach(() => {
    localStorage.clear();
    window.history.replaceState(null, '', '/');
    byCode.mockReset();
    swap.mockReset();
  });

  it('none: the plain calculator, nothing asked', async () => {
    expect(await start()).toBe('none:null');
    expect(byCode).not.toHaveBeenCalled();
    expect(swap).not.toHaveBeenCalled();
  });

  it('its code opens the company, with its settings', async () => {
    localStorage.setItem(KEY, 'K7QM4XPR');
    byCode.mockResolvedValue(akra('K7QM4XPR'));
    expect(await start()).toBe('Akraplast:true');
    expect(byCode).toHaveBeenCalledWith('K7QM4XPR');
  });

  it('the old link is swapped for the code, kept from then on', async () => {
    window.history.replaceState(null, '', '/?company=akra-plast');
    swap.mockResolvedValue('K7QM4XPR');
    byCode.mockResolvedValue(akra('K7QM4XPR'));
    expect(await start()).toBe('Akraplast:true');
    expect(swap).toHaveBeenCalledWith('akra-plast');
    expect(localStorage.getItem(KEY)).toBe('K7QM4XPR');
  });

  it('the old link once that’s over: asks for the code', async () => {
    window.history.replaceState(null, '', '/?company=akra-plast');
    swap.mockResolvedValue(null);
    expect(await start()).toBe('none:company.needCode');
    expect(byCode).not.toHaveBeenCalled();
  });

  it('a code changed by the admin is dropped: asks for the new one', async () => {
    localStorage.setItem(KEY, 'K7QM4XPR');
    byCode.mockResolvedValue({ found: null, reason: 'invalid' });
    expect(await start()).toBe('none:company.codeChanged');
    expect(localStorage.getItem(KEY)).toBeNull();
  });

  it('no answer: the code is kept for next time', async () => {
    localStorage.setItem(KEY, 'K7QM4XPR');
    byCode.mockResolvedValue({ found: null, reason: 'error' });
    expect(await start()).toBe('none:company.loadFailed');
    expect(localStorage.getItem(KEY)).toBe('K7QM4XPR');
  });

  it('a code wins over the address', async () => {
    localStorage.setItem(KEY, 'K7QM4XPR');
    window.history.replaceState(null, '', '/?company=other');
    byCode.mockResolvedValue(akra('K7QM4XPR'));
    expect(await start()).toBe('Akraplast:true');
    expect(swap).not.toHaveBeenCalled();
  });
});
