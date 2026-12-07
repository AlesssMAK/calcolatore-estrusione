import {
  useEffect,
  useId,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type CSSProperties,
  type ReactNode,
} from 'react';
import { createPortal } from 'react-dom';
import { useTranslation } from 'react-i18next';
import BareButton from './BareButton';
import MarqueeText from './MarqueeText';
import { CloseIcon, SearchIcon } from './ActionIcons';
import { useCatalog } from '../contexts/CatalogContext';
import { placeMenu } from '../hooks/useMenuPlacement';
import { deriveLabel } from '../lib/calcHistory';
import { loadCompanyCalcs, type CompanyCalc } from '../lib/sharedCalc';
import { isFinished } from '../utils/companyReport';
import {
  SEARCH_FIELDS,
  buildQuery,
  filterOptions,
  matchCalc,
  matchOrder,
  productOptions,
  sameName,
  sizesText,
  type SearchField,
  type SearchableOrder,
} from '../utils/search';

/** The most of each kind listed (the rest: type more). */
const MAX = 20;

type Order = SearchableOrder & { id: string };

interface Props {
  onClose: () => void;
  /** This calc: its name, the orders in the form, and the ones already
   *  completed. */
  current: { label: string; orders: Order[]; completed: Order[] };
  /** The company's code: its Produzione list is searched too. */
  companyCode: string | null;
  onOpenOrder: (orderId: string, completed: boolean) => void;
  onOpenCompany: (calc: CompanyCalc, orderIds: string[]) => void;
}

/** "Ord. 2016 · Onda · 200 × 2500, 50 × 2000". */
const orderLine = (o: SearchableOrder) =>
  [o.orderNumber?.trim(), o.productName?.trim(), sizesText(o)]
    .filter(Boolean)
    .join(' · ');

/** A calc's orders: in its form, then the completed ones. */
function calcOrders(
  values: { orders?: SearchableOrder[] } | undefined,
  completed: { order: SearchableOrder }[] | undefined
): { all: SearchableOrder[]; inForm: Set<SearchableOrder> } {
  const inForm = values?.orders ?? [];
  return {
    all: [...inForm, ...(completed ?? []).map(r => r.order)],
    inForm: new Set(inForm),
  };
}

function Section({ title, children }: { title: string; children: ReactNode }) {
  return (
    <section>
      <h3 className="mb-1.5 text-xs font-medium tracking-wide text-ink-soft uppercase">
        {title}
      </h3>
      <ul className="space-y-1.5">{children}</ul>
    </section>
  );
}

function Row({
  title,
  badge,
  lines,
  onClick,
}: {
  title: string;
  badge?: string;
  lines: string[];
  onClick: () => void;
}) {
  return (
    <li>
      <button
        type="button"
        onClick={onClick}
        className="w-full rounded-lg border border-neutral-200 bg-white px-3 py-2 text-left shadow-sm transition hover:border-brand-400 focus-visible:border-brand-600 focus-visible:ring-2 focus-visible:ring-brand-200 focus-visible:outline-none"
      >
        <span className="flex min-w-0 items-center gap-2">
          <span className="flex min-w-0 flex-1">
            <MarqueeText
              text={title}
              className="text-sm font-semibold text-ink"
            />
          </span>
          {badge && (
            <span className="shrink-0 rounded bg-neutral-100 px-1.5 py-0.5 text-[11px] font-medium text-ink-soft">
              {badge}
            </span>
          )}
        </span>
        {lines.map((l, i) => (
          <span key={i} className="mt-0.5 block truncate text-xs text-ink-soft">
            {l}
          </span>
        ))}
      </button>
    </li>
  );
}

/** «Filtri»: a field each, with an example. */
function FilterField({
  label,
  placeholder,
  value,
  onChange,
}: {
  label: string;
  placeholder: string;
  value: string;
  onChange: (v: string) => void;
}) {
  return (
    <label className="block min-w-0">
      <span className="mb-0.5 block truncate text-[11px] font-medium text-ink-soft sm:text-xs">
        {label}
      </span>
      {/* 16px on a phone: an iPhone zooms the page on anything smaller. */}
      <input
        type="search"
        value={value}
        onChange={e => onChange(e.target.value)}
        placeholder={placeholder}
        autoComplete="off"
        autoCorrect="off"
        spellCheck={false}
        className="h-9 w-full min-w-0 rounded-md border border-neutral-300 bg-white px-2 text-base text-ink shadow-sm focus:border-brand-600 focus:ring-2 focus:ring-brand-200 focus:outline-none sm:text-sm"
      />
    </label>
  );
}

/** The list's width at least (a half-width field is narrow for a name). */
const LIST_MIN_W = 240;

/**
 * «Filtri › Prodotto»: typed by hand, or picked from the list — the catalog's
 * products and those of the orders searched. The list opens with the field
 * (or ▾ alone: no keyboard on a phone) and narrows to what's typed.
 */
function ComboField({
  label,
  placeholder,
  value,
  onChange,
  options,
}: {
  label: string;
  placeholder: string;
  value: string;
  onChange: (v: string) => void;
  options: string[];
}) {
  const { t } = useTranslation();
  const listId = useId();
  const [open, setOpen] = useState(false);
  const [active, setActive] = useState(-1);
  // Opened by ▼: the whole list, whatever is typed.
  const [all, setAll] = useState(false);
  const boxRef = useRef<HTMLDivElement>(null);
  const listRef = useRef<HTMLUListElement>(null);
  const shown = useMemo(
    () => (all ? options : filterOptions(options, value)),
    [all, options, value]
  );
  const listOpen = open && shown.length > 0;
  const [place, setPlace] = useState<CSSProperties | null>(null);

  // Over the dialog (fixed: its scrolling can't cut it off), under the field
  // or above it when there's no room (the keyboard), as wide as a name needs.
  useLayoutEffect(() => {
    if (!listOpen) return;
    const put = () => {
      const el = boxRef.current;
      if (!el) return;
      const r = el.getBoundingClientRect();
      const { clientWidth, clientHeight } = document.documentElement;
      const width = Math.min(Math.max(r.width, LIST_MIN_W), clientWidth - 16);
      const { up, maxHeight } = placeMenu(el, 288);
      setPlace({
        position: 'fixed',
        left: Math.max(8, Math.min(r.left, clientWidth - width - 8)),
        width,
        maxHeight,
        ...(up ? { bottom: clientHeight - r.top + 4 } : { top: r.bottom + 4 }),
      });
    };
    put();
    window.addEventListener('scroll', put, true);
    window.addEventListener('resize', put);
    window.visualViewport?.addEventListener('resize', put);
    return () => {
      window.removeEventListener('scroll', put, true);
      window.removeEventListener('resize', put);
      window.visualViewport?.removeEventListener('resize', put);
    };
  }, [listOpen]);

  // A tap anywhere else closes it.
  useEffect(() => {
    if (!open) return;
    const onDown = (e: MouseEvent) => {
      const n = e.target as Node;
      if (!boxRef.current?.contains(n) && !listRef.current?.contains(n)) {
        setOpen(false);
      }
    };
    document.addEventListener('mousedown', onDown);
    return () => document.removeEventListener('mousedown', onDown);
  }, [open]);

  // The one picked with the arrows stays in sight.
  useEffect(() => {
    if (listOpen && active >= 0) {
      listRef.current?.children[active]?.scrollIntoView({ block: 'nearest' });
    }
  }, [listOpen, active]);

  const pick = (name: string) => {
    onChange(name);
    setOpen(false);
    setAll(false);
    setActive(-1);
  };

  return (
    <div className="block min-w-0">
      <label
        htmlFor={`${listId}-in`}
        className="mb-0.5 block truncate text-[11px] font-medium text-ink-soft sm:text-xs"
      >
        {label}
      </label>
      <div ref={boxRef} className="relative">
        {/* 16px on a phone: an iPhone zooms the page on anything smaller. */}
        <input
          id={`${listId}-in`}
          type="search"
          role="combobox"
          aria-expanded={listOpen}
          aria-controls={listId}
          aria-autocomplete="list"
          aria-activedescendant={
            listOpen && active >= 0 ? `${listId}-${active}` : undefined
          }
          value={value}
          onChange={e => {
            onChange(e.target.value);
            setOpen(true);
            setAll(false);
            setActive(-1);
          }}
          onFocus={() => setOpen(true)}
          onClick={() => setOpen(true)}
          onKeyDown={e => {
            if (e.key === 'ArrowDown') {
              e.preventDefault();
              setOpen(true);
              setActive(a => Math.min(a + 1, shown.length - 1));
            } else if (e.key === 'ArrowUp') {
              e.preventDefault();
              setActive(a => Math.max(a - 1, 0));
            } else if (e.key === 'Enter' && listOpen && active >= 0) {
              e.preventDefault();
              pick(shown[active]);
            } else if (e.key === 'Escape' && listOpen) {
              // the list closes, the search stays open — and what's typed
              // stays (a search field clears itself on Escape)
              e.preventDefault();
              e.nativeEvent.stopPropagation();
              setOpen(false);
            } else if (e.key === 'Tab') {
              setOpen(false);
            }
          }}
          placeholder={placeholder}
          autoComplete="off"
          autoCorrect="off"
          spellCheck={false}
          className={`h-9 w-full min-w-0 rounded-md border border-neutral-300 bg-white px-2 text-base text-ink shadow-sm focus:border-brand-600 focus:ring-2 focus:ring-brand-200 focus:outline-none sm:text-sm ${options.length > 0 ? 'pr-8' : ''}`}
        />
        {options.length > 0 && (
          <button
            type="button"
            tabIndex={-1}
            // (the field keeps its focus — or doesn't get it: no keyboard)
            onMouseDown={e => e.preventDefault()}
            onClick={() => {
              setOpen(!listOpen);
              setAll(!listOpen);
              setActive(-1);
            }}
            aria-label={t('search.productList')}
            title={t('search.productList')}
            className="absolute inset-y-0 right-0 flex w-8 items-center justify-center text-ink-soft transition hover:text-ink"
          >
            <span
              aria-hidden
              className={`text-xs transition ${listOpen ? 'rotate-180' : ''}`}
            >
              ▼
            </span>
          </button>
        )}
      </div>
      {listOpen &&
        place &&
        createPortal(
          <ul
            ref={listRef}
            id={listId}
            role="listbox"
            aria-label={label}
            style={place}
            className="z-60 overflow-y-auto rounded-md border border-neutral-200 bg-white py-1 shadow-lg"
          >
            {shown.map((name, i) => {
              const picked = sameName(name, value);
              return (
                <li
                  key={name}
                  id={`${listId}-${i}`}
                  role="option"
                  aria-selected={picked}
                  onMouseDown={e => e.preventDefault()}
                  onMouseEnter={() => setActive(i)}
                  onClick={() => pick(name)}
                  className={`flex cursor-pointer items-start gap-2 px-3 py-2 text-sm break-words ${
                    i === active ? 'bg-brand-50' : ''
                  } ${picked ? 'font-semibold text-brand-700' : 'text-ink'}`}
                >
                  <span className="min-w-0 flex-1">{name}</span>
                  {picked && <span aria-hidden>✓</span>}
                </li>
              );
            })}
          </ul>,
          document.body
        )}
    </div>
  );
}

/**
 * «Cerca»: what's typed — an order number, a product, a size (2500, 200x2500),
 * a calc's name — in this calc and in the company's Produzione. «Filtri»
 * narrow it: each field looks only at its own (an order number that is not a
 * size), together with the main words.
 * A tap opens it: the order in the form (or its result, when completed), or
 * the calc found, on its orders that matched.
 */
export default function SearchDialog({
  onClose,
  current,
  companyCode,
  onOpenOrder,
  onOpenCompany,
}: Props) {
  const { t } = useTranslation();
  const { products } = useCatalog();
  const [query, setQuery] = useState('');
  const [filters, setFilters] = useState<Partial<Record<SearchField, string>>>(
    {}
  );
  const [filtersOpen, setFiltersOpen] = useState(false);
  const activeFilters = SEARCH_FIELDS.filter(k => filters[k]?.trim()).length;
  const [company, setCompany] = useState<CompanyCalc[] | null>(null);
  const [now] = useState(() => new Date());

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    document.addEventListener('keydown', onKey);
    const prev = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    return () => {
      document.removeEventListener('keydown', onKey);
      document.body.style.overflow = prev;
    };
  }, [onClose]);

  useEffect(() => {
    if (!companyCode) return;
    let cancelled = false;
    void loadCompanyCalcs(companyCode).then(list => {
      if (!cancelled) setCompany(list ?? []);
    });
    return () => {
      cancelled = true;
    };
  }, [companyCode]);

  const found = useMemo(() => {
    const q = buildQuery(query, filters);
    if (!q) return null;
    const hit = (o: SearchableOrder) => matchOrder(o, q, current.label);
    const inForm = current.orders.filter(hit).slice(0, MAX);
    const completed = current.completed.filter(hit).slice(0, MAX);
    const inCompany = (company ?? [])
      .flatMap(calc => {
        const p = calc.payload;
        const { all, inForm: form } = calcOrders(p.values, p.completedRows);
        const m = matchCalc(p.label ?? deriveLabel(p.result), all, q);
        return m ? [{ calc, orders: m.orders, form }] : [];
      })
      .slice(0, MAX);
    return { inForm, completed, inCompany };
  }, [query, filters, current, company]);

  // «Prodotto»'s list: the catalog's, and those of the orders searched.
  const productList = useMemo(
    () =>
      productOptions([
        ...products.map(p => p.name),
        ...current.orders.map(o => o.productName),
        ...current.completed.map(o => o.productName),
        ...(company ?? []).flatMap(c =>
          calcOrders(c.payload.values, c.payload.completedRows).all.map(
            o => o.productName
          )
        ),
      ]),
    [products, current, company]
  );

  const nothing =
    found &&
    found.inForm.length + found.completed.length + found.inCompany.length ===
      0 &&
    (!companyCode || company !== null);
  /** The ids to open in the form of a calc found (its completed ones aren't). */
  const formIds = (orders: SearchableOrder[], form: Set<SearchableOrder>) =>
    orders.flatMap(o => (form.has(o) && o.id ? [o.id] : []));

  return createPortal(
    // Phones: full screen, the field on top; sm+: a centred card.
    <div
      className="fixed inset-0 z-50 flex items-stretch justify-center bg-black/50 sm:items-start sm:p-4 sm:pt-[10vh]"
      role="dialog"
      aria-modal="true"
      aria-label={t('search.open')}
      onClick={onClose}
    >
      <div
        onClick={e => e.stopPropagation()}
        className="flex h-full w-full flex-col overflow-hidden bg-surface-alt shadow-xl sm:h-auto sm:max-h-[80vh] sm:max-w-lg sm:rounded-xl"
      >
        <div className="flex items-center gap-2 border-b border-neutral-200 bg-white px-3 py-2.5">
          <SearchIcon className="h-5 w-5 shrink-0 text-ink-soft" />
          {/* 16px: an iPhone zooms the page on anything smaller. */}
          <input
            type="search"
            autoFocus
            value={query}
            onChange={e => setQuery(e.target.value)}
            placeholder={t('search.placeholder')}
            aria-label={t('search.placeholder')}
            enterKeyHint="search"
            autoComplete="off"
            autoCorrect="off"
            spellCheck={false}
            className="h-9 min-w-0 flex-1 rounded-md border border-neutral-300 bg-white px-2 text-base text-ink shadow-sm focus:border-brand-600 focus:ring-2 focus:ring-brand-200 focus:outline-none sm:text-sm"
          />
          <BareButton
            onClick={onClose}
            title={t('search.close')}
            iconCls="text-ink-soft group-hover/ib:text-ink group-focus-visible/ib:text-ink"
          >
            <CloseIcon className="h-5 w-5" />
          </BareButton>
        </div>

        {/* «Filtri»: each field on its own, with the words above. */}
        <div className="border-b border-neutral-200 bg-white px-3 pb-2">
          <div className="flex items-center justify-between gap-2">
            <button
              type="button"
              onClick={() => setFiltersOpen(o => !o)}
              aria-expanded={filtersOpen}
              className="flex items-center gap-1 py-1 text-xs font-medium text-ink-soft transition hover:text-ink sm:text-sm"
            >
              <span aria-hidden>{filtersOpen ? '▾' : '▸'}</span>
              {t('search.filters')}
              {activeFilters > 0 && (
                <span className="ml-1 rounded-full bg-brand-600 px-1.5 text-[11px] font-semibold text-white">
                  {activeFilters}
                </span>
              )}
            </button>
            {activeFilters > 0 && (
              <button
                type="button"
                onClick={() => setFilters({})}
                className="py-1 text-xs font-medium text-brand-700 transition hover:text-brand-800 sm:text-sm"
              >
                {t('search.clearFilters')}
              </button>
            )}
          </div>
          {filtersOpen && (
            <div className="mt-1 grid grid-cols-2 gap-x-2 gap-y-1.5">
              {SEARCH_FIELDS.map(k => {
                const field = {
                  label: t(`search.fields.${k}`),
                  placeholder: t(`search.examples.${k}`),
                  value: filters[k] ?? '',
                  onChange: (v: string) => setFilters(f => ({ ...f, [k]: v })),
                };
                return k === 'product' ? (
                  <ComboField key={k} {...field} options={productList} />
                ) : (
                  <FilterField key={k} {...field} />
                );
              })}
            </div>
          )}
        </div>

        <div className="min-h-0 flex-1 space-y-4 overflow-y-auto p-3 sm:p-4">
          {!found ? (
            <p className="py-4 text-center text-sm text-ink-soft">
              {t('search.hint')}
            </p>
          ) : nothing ? (
            <p className="py-4 text-center text-sm text-ink-soft">
              {t('search.none')}
            </p>
          ) : (
            <>
              {found.inForm.length + found.completed.length > 0 && (
                <Section title={t('search.current')}>
                  {found.inForm.map(o => (
                    <Row
                      key={o.id}
                      title={`#${current.orders.indexOf(o) + 1} ${o.orderNumber?.trim() || o.productName?.trim() || ''}`.trim()}
                      lines={[orderLine(o)]}
                      onClick={() => onOpenOrder(o.id, false)}
                    />
                  ))}
                  {found.completed.map(o => (
                    <Row
                      key={o.id}
                      title={
                        o.orderNumber?.trim() || o.productName?.trim() || '—'
                      }
                      badge={t('search.done')}
                      lines={[orderLine(o)]}
                      onClick={() => onOpenOrder(o.id, true)}
                    />
                  ))}
                </Section>
              )}
              {companyCode &&
                (found.inCompany.length > 0 || company === null) && (
                  <Section title={t('search.production')}>
                    {company === null ? (
                      <li className="text-sm text-ink-soft">
                        {t('search.loading')}
                      </li>
                    ) : (
                      found.inCompany.map(({ calc, orders, form }) => (
                        <Row
                          key={calc.id}
                          title={
                            calc.payload.label ??
                            deriveLabel(calc.payload.result)
                          }
                          badge={
                            isFinished(calc.payload, now)
                              ? t('search.done')
                              : undefined
                          }
                          lines={orders.slice(0, 3).map(orderLine)}
                          onClick={() =>
                            onOpenCompany(calc, formIds(orders, form))
                          }
                        />
                      ))
                    )}
                  </Section>
                )}
            </>
          )}
        </div>
      </div>
    </div>,
    document.body
  );
}
