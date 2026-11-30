import {
  createContext,
  useContext,
  useEffect,
  useMemo,
  useState,
  type ReactNode,
} from 'react';
import {
  codeForSlug,
  DEFAULT_COMPANY_SETTINGS,
  fetchCompanyByCode,
  type CatalogProduct,
  type Company,
  type CompanySettings,
} from '../lib/catalog';
import {
  clearCompanyCode,
  hasCompanyConnection,
  legacyCompanySlug,
  loadCompanyCode,
  saveCompanyCode,
} from '../lib/companyCode';

interface CatalogState {
  company: Company | null;
  products: CatalogProduct[];
  /** Per-company settings; app defaults when no company is connected. */
  settings: CompanySettings;
  loading: boolean;
  /** Why there's no company though this device was connected to one — an
   *  i18n key: the code changed («Nuovo Codice»), the old link no longer
   *  enough, or no answer (offline). */
  error: string | null;
}

const CatalogCtx = createContext<CatalogState>({
  company: null,
  products: [],
  settings: DEFAULT_COMPANY_SETTINGS,
  loading: false,
  error: null,
});

export function CatalogProvider({ children }: { children: ReactNode }) {
  const [company, setCompany] = useState<Company | null>(null);
  const [products, setProducts] = useState<CatalogProduct[]>([]);
  const [settings, setSettings] = useState<CompanySettings>(
    DEFAULT_COMPANY_SETTINGS,
  );
  // Start "loading" when there is a company to load so route guards (e.g.
  // Piramide) wait for the real settings instead of acting on the defaults on
  // the very first render (which would wrongly redirect on a hard reload).
  const [loading, setLoading] = useState(hasCompanyConnection);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    // The company comes with this device's code; a device reached by the
    // company's old link swaps it for the code while the server allows it.
    const stored = loadCompanyCode();
    const legacy = stored ? null : legacyCompanySlug();
    if (!stored && !legacy) return;

    let cancelled = false;
    setLoading(true);
    setError(null);
    (async () => {
      try {
        let code = stored;
        if (!code && legacy) {
          const swapped = await codeForSlug(legacy);
          if (cancelled) return;
          if (swapped === 'error') {
            setError('company.loadFailed');
            return;
          }
          if (!swapped) {
            setError('company.needCode');
            return;
          }
          code = swapped;
          saveCompanyCode(code);
        }
        if (!code) return;
        const lookup = await fetchCompanyByCode(code);
        if (cancelled) return;
        if (!lookup.found) {
          // A code that opens nothing (changed by the admin) is dropped: the
          // device asks for the new one. No answer keeps it for next time.
          if (lookup.reason === 'invalid') clearCompanyCode();
          setError(lookup.reason === 'invalid' ? 'company.codeChanged' : 'company.loadFailed');
          return;
        }
        const { company: c, products: items, settings: s } = lookup.found;
        setCompany(c);
        // iOS labels the home-screen icon from this meta. The company itself
        // reaches the install through the manifest (public/pwa-boot.js).
        const homeTitle = document.querySelector<HTMLMetaElement>(
          'meta[name="apple-mobile-web-app-title"]',
        );
        if (homeTitle) homeTitle.content = c.name;
        setProducts(items);
        setSettings(s);
      } finally {
        if (!cancelled) setLoading(false);
      }
    })();
    return () => {
      cancelled = true;
    };
  }, []);

  const value = useMemo<CatalogState>(
    () => ({ company, products, settings, loading, error }),
    [company, products, settings, loading, error],
  );

  return <CatalogCtx.Provider value={value}>{children}</CatalogCtx.Provider>;
}

export function useCatalog(): CatalogState {
  return useContext(CatalogCtx);
}
