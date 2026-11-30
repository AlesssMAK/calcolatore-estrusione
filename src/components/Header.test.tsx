import { fireEvent, render, screen } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import {
  afterEach,
  beforeAll,
  beforeEach,
  describe,
  expect,
  it,
  vi,
} from 'vitest';
import { DEFAULT_COMPANY_SETTINGS, type Company } from '../lib/catalog';
import i18n from '../i18n';
import en from '../locales/en.json';
import Header from './Header';

const state = vi.hoisted(() => ({
  company: null as Company | null,
  error: null as string | null,
}));
vi.mock('../contexts/CatalogContext', () => ({
  useCatalog: () => ({
    company: state.company,
    products: [],
    settings: DEFAULT_COMPANY_SETTINGS,
    loading: false,
    error: state.error,
  }),
}));

const AKRA: Company = {
  id: 'c1',
  slug: 'akra-plast',
  name: 'Akraplast',
  code: 'K7QM4XPR',
};
const assign = vi.fn();

function setup() {
  render(
    <MemoryRouter>
      <Header />
    </MemoryRouter>
  );
}

describe('Header — the company of this device', () => {
  beforeAll(async () => {
    await i18n.changeLanguage('en');
  });
  beforeEach(() => {
    localStorage.clear();
    state.company = null;
    state.error = null;
    assign.mockReset();
    vi.stubGlobal('location', { ...window.location, assign });
  });
  afterEach(() => {
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  it('none: «Collega Azienda», in the browser too', () => {
    setup();
    expect(
      screen.getByRole('button', { name: new RegExp(en.company.connect) })
    ).toBeInTheDocument();
  });

  it('why it isn’t connected any more', () => {
    state.error = 'company.codeChanged';
    setup();
    expect(
      screen.getByText(new RegExp(en.company.codeChanged))
    ).toBeInTheDocument();
    expect(
      screen.getByRole('button', { name: new RegExp(en.company.connect) })
    ).toBeInTheDocument();
  });

  it('«Scollega» asks, then forgets the code and goes to the plain calculator', () => {
    state.company = AKRA;
    localStorage.setItem('calc.companyCode', 'K7QM4XPR');
    setup();
    expect(screen.getByText('Akraplast')).toBeInTheDocument();
    expect(
      screen.queryByRole('button', { name: new RegExp(en.company.connect) })
    ).toBeNull();

    const ask = vi.spyOn(window, 'confirm').mockReturnValue(false);
    fireEvent.click(
      screen.getByRole('button', { name: en.company.disconnect })
    );
    expect(ask).toHaveBeenCalledOnce();
    expect(localStorage.getItem('calc.companyCode')).toBe('K7QM4XPR');

    ask.mockReturnValue(true);
    fireEvent.click(
      screen.getByRole('button', { name: en.company.disconnect })
    );
    expect(localStorage.getItem('calc.companyCode')).toBeNull();
    expect(assign).toHaveBeenCalledWith('/');
  });
});
