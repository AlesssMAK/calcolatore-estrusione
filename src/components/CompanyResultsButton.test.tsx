import { fireEvent, render, screen } from '@testing-library/react';
import { MemoryRouter, useLocation } from 'react-router-dom';
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { DEFAULT_COMPANY_SETTINGS } from '../lib/catalog';
import i18n from '../i18n';
import CompanyResultsButton from './CompanyResultsButton';

const state = vi.hoisted(() => ({
  calcs: [] as unknown[],
  // labels of the calcs done by now
  done: new Set<string>(),
  // (the same objects every render, as the real context's)
  catalog: null as unknown,
  auth: { companyId: null, isSuper: false },
}));
vi.mock('../contexts/CatalogContext', () => ({
  useCatalog: () =>
    (state.catalog ??= {
      company: { id: 'c1', slug: 'test', name: 'Test', code: 'TESTCODE' },
      settings: DEFAULT_COMPANY_SETTINGS,
    }),
}));
vi.mock('../contexts/AuthContext', () => ({
  useAuth: () => state.auth,
}));
vi.mock('../lib/sharedCalc', () => ({
  fetchCompanyCalcs: async () => state.calcs,
}));
vi.mock('../utils/companyReport', () => ({
  onProductionList: () => true,
  isFinished: (p: { label?: string }) => state.done.has(p.label ?? ''),
}));

const calc = (label: string) => ({
  id: label,
  payload: { label, values: { settings: {}, orders: [] }, result: { rows: [] } },
  version: 1,
  updatedAt: null,
  isEditable: false,
});

function Where() {
  const { pathname, state: s } = useLocation();
  return <output data-testid="where">{`${pathname} ${JSON.stringify(s)}`}</output>;
}

async function openMenu() {
  render(
    <MemoryRouter initialEntries={['/']}>
      <CompanyResultsButton onOpen={() => {}} onOpenReport={() => {}} />
      <Where />
    </MemoryRouter>,
  );
  fireEvent.click(
    screen.getByRole('button', { name: new RegExp(i18n.t('company.results')) }),
  );
  await screen.findByText('A');
}

describe('CompanyResultsButton — «Grafico» under «Report»', () => {
  beforeAll(async () => {
    await i18n.changeLanguage('it');
  });
  beforeEach(() => {
    localStorage.clear();
    state.calcs = [calc('A'), calc('B')];
    state.done = new Set();
    // Not in jsdom (the scrolling names).
    vi.stubGlobal(
      'ResizeObserver',
      class {
        observe() {}
        disconnect() {}
      },
    );
  });
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it('with one in production: opens the Produzione chart, ← back here', async () => {
    state.done = new Set(['A']);
    await openMenu();
    const report = screen.getByRole('button', { name: i18n.t('report.open') });
    const chart = screen.getByRole('button', { name: i18n.t('chart.open') });
    // right under it
    expect(report.nextElementSibling).toBe(chart);
    fireEvent.click(chart);
    expect(screen.getByTestId('where').textContent).toBe(
      '/produzione/grafico {"chart":true,"from":"calc"}',
    );
  });

  it('all of them done: no «Grafico» (as on the Produzione page)', async () => {
    state.done = new Set(['A', 'B']);
    await openMenu();
    expect(screen.getByRole('button', { name: i18n.t('report.open') })).toBeTruthy();
    expect(screen.queryByRole('button', { name: i18n.t('chart.open') })).toBeNull();
  });
});
