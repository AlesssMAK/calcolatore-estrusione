import { useEffect, useMemo, useState, type ReactNode } from 'react';
import { createPortal } from 'react-dom';
import { useTranslation } from 'react-i18next';
import BareButton from './BareButton';
import MarqueeText from './MarqueeText';
import { CloseIcon, SearchIcon } from './ActionIcons';
import { deriveLabel } from '../lib/calcHistory';
import { loadCompanyCalcs, type CompanyCalc } from '../lib/sharedCalc';
import { isFinished } from '../utils/companyReport';
import {
  matchCalc,
  matchesAll,
  orderHaystack,
  searchWords,
  sizesText,
  type SearchableOrder,
} from '../utils/search';

/** The most of each kind listed (the rest: type more). */
const MAX = 20;

type Order = SearchableOrder & { id: string };

interface Props {
  onClose: () => void;
  /** This calc: the orders in the form, and the ones already completed. */
  current: { orders: Order[]; completed: Order[] };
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

/**
 * «Cerca»: what's typed — an order number, a product, a size (2500, 200x2500),
 * a calc's name — in this calc and in the company's Produzione.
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
  const [query, setQuery] = useState('');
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

  const words = searchWords(query);
  const found = useMemo(() => {
    if (words.length === 0) return null;
    const hit = (o: SearchableOrder) => matchesAll(orderHaystack(o), words);
    const inForm = current.orders.filter(hit).slice(0, MAX);
    const completed = current.completed.filter(hit).slice(0, MAX);
    const inCompany = (company ?? [])
      .flatMap(calc => {
        const p = calc.payload;
        const { all, inForm: form } = calcOrders(p.values, p.completedRows);
        const m = matchCalc(p.label ?? deriveLabel(p.result), all, words);
        return m ? [{ calc, orders: m.orders, form }] : [];
      })
      .slice(0, MAX);
    return { inForm, completed, inCompany };
    // (words: from query)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [query, current, company]);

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
