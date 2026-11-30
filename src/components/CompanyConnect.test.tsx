import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  DEFAULT_COMPANY_SETTINGS,
  fetchCompanyByCode,
  type CodeLookup,
} from '../lib/catalog';
import CompanyConnect from './CompanyConnect';

vi.mock('../lib/catalog', async importActual => ({
  ...(await importActual<typeof import('../lib/catalog')>()),
  fetchCompanyByCode: vi.fn(),
}));
const lookup = vi.mocked(fetchCompanyByCode);

const KEY = 'calc.companyCode';
const reload = vi.fn();
const AKRA: CodeLookup = {
  found: {
    company: {
      id: 'c1',
      slug: 'akra-plast',
      name: 'Akraplast',
      code: 'K7QM4XPR',
    },
    products: [],
    settings: DEFAULT_COMPANY_SETTINGS,
  },
};

/** Open the window. No i18n instance here: labels are their keys. */
function open() {
  render(<CompanyConnect className="" />);
  fireEvent.click(screen.getByRole('button', { name: /company\.connect$/ }));
  return screen.getByRole('textbox');
}
const confirm = () =>
  screen.getByRole('button', { name: 'company.connectConfirm' });
function send(field: HTMLElement, text: string) {
  fireEvent.change(field, { target: { value: text } });
  fireEvent.click(confirm());
}

describe('Collega Azienda', () => {
  beforeEach(() => {
    localStorage.clear();
    reload.mockReset();
    lookup.mockReset();
    vi.stubGlobal('location', { ...window.location, reload });
  });
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it('keeps the code of a company and reloads on it', async () => {
    lookup.mockResolvedValue(AKRA);
    send(open(), 'K7QM-4XPR');
    await waitFor(() => expect(reload).toHaveBeenCalledOnce());
    expect(lookup).toHaveBeenCalledWith('K7QM4XPR');
    expect(localStorage.getItem(KEY)).toBe('K7QM4XPR');
  });

  it('however it was typed', async () => {
    lookup.mockResolvedValue(AKRA);
    send(open(), ' k7qm 4xpr ');
    await waitFor(() => expect(reload).toHaveBeenCalledOnce());
    expect(lookup).toHaveBeenCalledWith('K7QM4XPR');
  });

  it('a code that opens nothing is not kept, and what was typed stays', async () => {
    lookup.mockResolvedValue({ found: null, reason: 'invalid' });
    const field = open();
    send(field, 'K7QM-4XPA');
    expect(await screen.findByRole('alert')).toHaveTextContent(
      'company.connectFailed'
    );
    expect(localStorage.getItem(KEY)).toBeNull();
    expect(reload).not.toHaveBeenCalled();
    expect(field).toHaveValue('K7QM-4XPA');
    expect(field).toBeEnabled();
  });

  it('no answer: says so, not that the code is wrong', async () => {
    lookup.mockResolvedValue({ found: null, reason: 'error' });
    send(open(), 'K7QM-4XPR');
    expect(await screen.findByRole('alert')).toHaveTextContent(
      'company.loadFailed'
    );
    expect(localStorage.getItem(KEY)).toBeNull();
  });

  it.each([
    'akra-plast',
    'https://extrusion-calculator.com/?company=akra-plast',
    'K7QM-4XP',
    'O0I1-L111',
  ])('"%s" is no code: not even looked up', text => {
    send(open(), text);
    expect(screen.getByRole('alert')).toHaveTextContent(
      'company.connectFailed'
    );
    expect(lookup).not.toHaveBeenCalled();
  });

  it('typing again clears the message', () => {
    const field = open();
    send(field, 'a b');
    fireEvent.change(field, { target: { value: 'a' } });
    expect(screen.queryByRole('alert')).not.toBeInTheDocument();
  });

  it('nothing typed: nothing to confirm', () => {
    open();
    expect(confirm()).toBeDisabled();
  });

  it('closes without keeping anything', () => {
    const field = open();
    fireEvent.change(field, { target: { value: 'K7QM-4XPR' } });
    fireEvent.keyDown(document, { key: 'Escape' });
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
    expect(localStorage.getItem(KEY)).toBeNull();
  });
});
