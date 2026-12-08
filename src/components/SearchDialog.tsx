import { Fragment, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { createPortal } from 'react-dom';
import { useTranslation } from 'react-i18next';
import BareButton from './BareButton';
import ComboField from './ComboField';
import MarqueeText from './MarqueeText';
import { BoxIcon, CloseIcon, HashIcon, SearchIcon } from './ActionIcons';
import { useCatalog } from '../contexts/CatalogContext';
import { deriveLabel } from '../lib/calcHistory';
import { loadCompanyCalcs, type CompanyCalc } from '../lib/sharedCalc';
import { isFinished } from '../utils/companyReport';
import {
  buildQuery,
  matchCalc,
  matchOrder,
  matchRanges,
  productOptions,
  searchWords,
  sizesText,
  type SearchMode,
  type SearchableOrder,
} from '../utils/search';

/** The most of each kind listed (the rest: type more). */
const MAX = 20;

type Order = SearchableOrder & { id: string };
type Current = { label: string; orders: Order[]; completed: Order[] };
const NO_CALC: Current = { label: '', orders: [], completed: [] };

interface Props {
  onClose: () => void;
  /** This calc: its name, the orders in the form, and the ones already
   *  completed. None (the Produzione / Completati pages): only Produzione. */
  current?: Current;
  /** The company's code: its Produzione list is searched too. */
  companyCode: string | null;
  onOpenOrder?: (orderId: string, completed: boolean) => void;
  /** A calc found in Produzione: opened on the orders that matched (those
   *  in its form first; none — found by its name). */
  onOpenCompany: (calc: CompanyCalc, orderIds: string[]) => void;
}

/** A piece of a card's text, with the words to mark in it. */
type Part = { text: string; words: string[] };

/** What was found by, per piece: the words typed, where the search looked. */
type Marks = { number: string[]; product: string[]; sizes: string[]; calc: string[] };

function marksFor(mode: SearchMode, words: string[]): Marks {
  const none: string[] = [];
  return {
    number: mode === 'product' ? none : words,
    product: mode === 'orderNumber' ? none : words,
    sizes: mode === 'all' ? words : none,
    calc: mode === 'all' ? words : none,
  };
}

/** "Ord. 2016 · Onda · 200 × 2500, 50 × 2000" — less `skip` (what the
 *  card's title shows already). */
function orderParts(o: SearchableOrder, m: Marks, skip?: 'number' | 'product'): Part[] {
  return [
    skip === 'number' ? '' : (o.orderNumber?.trim() ?? ''),
    skip === 'product' ? '' : (o.productName?.trim() ?? ''),
    sizesText(o),
  ].flatMap((text, i) =>
    text ? [{ text, words: [m.number, m.product, m.sizes][i] }] : []
  );
}

/** An order's title: its number, or its product when it has none. */
function orderTitle(o: SearchableOrder, m: Marks) {
  const number = o.orderNumber?.trim();
  if (number) return { part: { text: number, words: m.number }, skip: 'number' as const };
  const product = o.productName?.trim();
  if (product) return { part: { text: product, words: m.product }, skip: 'product' as const };
  return { part: { text: '—', words: [] }, skip: undefined };
}

/** The text, the words found in it marked. */
function Marked({ text, words }: Part) {
  const ranges = matchRanges(text, words);
  if (ranges.length === 0) return text;
  const out: ReactNode[] = [];
  let at = 0;
  ranges.forEach(([start, end], i) => {
    out.push(
      <Fragment key={i}>
        {text.slice(at, start)}
        <mark className="rounded-sm bg-amber-200 px-px text-ink">
          {text.slice(start, end)}
        </mark>
      </Fragment>
    );
    at = end;
  });
  out.push(text.slice(at));
  return out;
}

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
  prefix = '',
  title,
  badge,
  lines,
  onClick,
}: {
  /** Before the title, never marked ("#3 "). */
  prefix?: string;
  title: Part;
  badge?: string;
  lines: Part[][];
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
              text={prefix + title.text}
              className="text-sm font-semibold text-ink"
            >
              {prefix}
              <Marked {...title} />
            </MarqueeText>
          </span>
          {badge && (
            <span className="shrink-0 rounded bg-neutral-100 px-1.5 py-0.5 text-[11px] font-medium text-ink-soft">
              {badge}
            </span>
          )}
        </span>
        {lines.map((parts, i) => (
          <span key={i} className="mt-0.5 block text-xs break-words text-ink-soft">
            {parts.map((p, j) => (
              <Fragment key={j}>
                {j > 0 && ' · '}
                <Marked {...p} />
              </Fragment>
            ))}
          </span>
        ))}
      </button>
    </li>
  );
}

/** A button by the field: where the search looks (tapped again: everywhere). */
function ModeButton({
  on,
  title,
  onClick,
  children,
}: {
  on: boolean;
  title: string;
  onClick: () => void;
  children: ReactNode;
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      aria-pressed={on}
      aria-label={title}
      title={title}
      className={`flex h-9 w-9 shrink-0 items-center justify-center rounded-md border shadow-sm transition focus-visible:ring-2 focus-visible:ring-brand-200 focus-visible:outline-none ${
        on
          ? 'border-brand-600 bg-brand-600 text-white'
          : 'border-neutral-300 bg-white text-ink-soft hover:border-brand-400 hover:text-ink'
      }`}
    >
      {children}
    </button>
  );
}

/**
 * «Cerca»: what's typed — an order number, a product, a size (2500, 200x2500),
 * a calc's name — in this calc and in the company's Produzione; or, with the
 * buttons by the field, only the order numbers, or a product (its list in the
 * field). What it was found by is marked in each card.
 * A tap opens it: the order in the form (or its result, when completed), or
 * the calc found, on its orders that matched.
 */
export default function SearchDialog({
  onClose,
  current = NO_CALC,
  companyCode,
  onOpenOrder,
  onOpenCompany,
}: Props) {
  const { t } = useTranslation();
  const { products } = useCatalog();
  const [query, setQuery] = useState('');
  const [mode, setMode] = useState<SearchMode>('all');
  // Each tap on the product button: its whole list, in the field.
  const [listAsked, setListAsked] = useState(0);
  const inputRef = useRef<HTMLInputElement>(null);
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

  // The product button's list: the catalog's, and those of the orders searched.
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

  const found = useMemo(() => {
    const q = buildQuery(query, mode, productList);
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
  }, [query, mode, productList, current, company]);

  const marks = marksFor(mode, searchWords(query));
  const pickMode = (m: SearchMode) => {
    const next = mode === m ? 'all' : m;
    setMode(next);
    if (next === 'product') {
      // a pick from the list (what was typed for the rest goes); the list,
      // not the keyboard over it
      setQuery('');
      inputRef.current?.blur();
      setListAsked(n => n + 1);
    } else inputRef.current?.focus();
  };

  const nothing =
    found &&
    found.inForm.length + found.completed.length + found.inCompany.length ===
      0 &&
    (!companyCode || company !== null);
  /** The orders of a calc found to open it on: in its form first, then the
   *  completed ones. */
  const foundIds = (orders: SearchableOrder[], form: Set<SearchableOrder>) =>
    [...orders.filter(o => form.has(o)), ...orders.filter(o => !form.has(o))].flatMap(
      o => (o.id ? [o.id] : [])
    );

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
          <SearchIcon className="hidden h-5 w-5 shrink-0 text-ink-soft sm:block" />
          <div className="min-w-0 flex-1">
            <ComboField
              placeholder={
                mode === 'orderNumber'
                  ? t('search.fields.orderNumber')
                  : mode === 'product'
                    ? t('search.fields.product')
                    : t('search.placeholder')
              }
              value={query}
              onChange={setQuery}
              options={mode === 'product' ? productList : []}
              openAll={listAsked}
              inputRef={inputRef}
              autoFocus
              enterKeyHint="search"
            />
          </div>
          <ModeButton
            on={mode === 'orderNumber'}
            title={t('search.byNumber')}
            onClick={() => pickMode('orderNumber')}
          >
            <HashIcon className="h-5 w-5" />
          </ModeButton>
          <ModeButton
            on={mode === 'product'}
            title={t('search.productList')}
            onClick={() => pickMode('product')}
          >
            <BoxIcon className="h-5 w-5" />
          </ModeButton>
          <BareButton
            onClick={onClose}
            title={t('search.close')}
            iconCls="text-ink-soft group-hover/ib:text-ink group-focus-visible/ib:text-ink"
          >
            <CloseIcon className="h-5 w-5" />
          </BareButton>
        </div>

        <div className="min-h-0 flex-1 space-y-4 overflow-y-auto p-3 sm:p-4">
          {!found ? (
            <div className="space-y-2 py-4 text-center text-sm text-ink-soft">
              <p>{t('search.hint')}</p>
              <p className="flex flex-wrap items-center justify-center gap-x-4 gap-y-1 text-xs">
                <span className="inline-flex items-center gap-1">
                  <HashIcon className="h-4 w-4" />
                  {t('search.fields.orderNumber')}
                </span>
                <span className="inline-flex items-center gap-1">
                  <BoxIcon className="h-4 w-4" />
                  {t('search.productList')}
                </span>
              </p>
            </div>
          ) : nothing ? (
            <p className="py-4 text-center text-sm text-ink-soft">
              {t('search.none')}
            </p>
          ) : (
            <>
              {found.inForm.length + found.completed.length > 0 && (
                <Section title={t('search.current')}>
                  {found.inForm.map(o => {
                    const { part, skip } = orderTitle(o, marks);
                    return (
                      <Row
                        key={o.id}
                        prefix={`#${current.orders.indexOf(o) + 1} `}
                        title={part}
                        lines={[orderParts(o, marks, skip)]}
                        onClick={() => onOpenOrder?.(o.id, false)}
                      />
                    );
                  })}
                  {found.completed.map(o => {
                    const { part, skip } = orderTitle(o, marks);
                    return (
                      <Row
                        key={o.id}
                        title={part}
                        badge={t('search.done')}
                        lines={[orderParts(o, marks, skip)]}
                        onClick={() => onOpenOrder?.(o.id, true)}
                      />
                    );
                  })}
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
                          title={{
                            text:
                              calc.payload.label ??
                              deriveLabel(calc.payload.result),
                            words: marks.calc,
                          }}
                          badge={
                            isFinished(calc.payload, now)
                              ? t('search.done')
                              : undefined
                          }
                          lines={orders
                            .slice(0, 3)
                            .map(o => orderParts(o, marks))}
                          onClick={() =>
                            onOpenCompany(calc, foundIds(orders, form))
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
