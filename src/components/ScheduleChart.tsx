import {
  Fragment,
  useCallback,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type CSSProperties,
  type KeyboardEvent as ReactKeyboardEvent,
  type MouseEvent as ReactMouseEvent,
  type ReactNode,
} from 'react';
import { useTranslation } from 'react-i18next';
import { CheckIcon, CloseIcon, GanttIcon, HashIcon, MinusIcon, PlusIcon } from './ActionIcons';
import { useMediaQuery } from '../hooks/useMediaQuery';
import { fmtPause, pauseColorHex } from '../lib/pauseReasons';
import {
  chartAxis,
  chartTicks,
  type ChartModel,
  type ChartPiece,
  type ChartSection,
  type ChartStop,
  type ChartTarget,
} from '../utils/chartModel';
import { formatDayParts, formatDuration, formatSpan } from '../utils/format';
import { matchesAll, normalizeText, searchWords } from '../utils/search';
import { flashJump } from '../utils/tapToJump';

/** The scales, px an hour. */
const ZOOM = [12, 24, 48, 96, 192, 384];
/** The ticks' steps (minutes): the first leaving room for a label. */
const STEPS = [15, 30, 60, 120, 240, 360, 720, 1440];
const ORIENT_KEY = 'chart.orientation';
/** The calcs taken off the company's chart (their ids). */
const HIDDEN_KEY = 'chart.hidden';
/** Room before the first moment and after the last (px). */
const PAD = 14;

// Down the page: the scale's column; in a lane the blocks, the gaps; a lane's
// least width (several calcs) and the row of their names over them.
const V = { axis: 60, block: 18, gap: 6, lane: 144, head: 30 };
// Across: the scale's row; in a lane the blocks, the gaps, the orders; a
// calc's name over its lane.
const H = { axis: 50, block: 22, gap: 6, main: 120, head: 24 };
/** The days' band: over the hours (across), beside them (down). */
const DAY = 18;
/** Between two orders' figures (px). */
const FIG_GAP = 4;
/** A size's white box in from its order's edge (px). */
const INSET = 2;
/** Down the page, an order narrower than this (px): its words written down
 *  it, beside its sizes. */
const NARROW = 200;
/** How deep an order's torn edge is (where the line stands still; px). */
const TEAR = 6;

/** A group's fill (Order.sizeGroupStyle.fill). */
const GROUP_FILL = ['', 'bg-pink-50', 'bg-amber-50', 'bg-green-50'];

/** A calc on the chart: a lane along the time. */
export interface ChartLane {
  key: string;
  /** Its name over it (the company's chart). */
  label?: string;
  /** Beside its name: «⏸ Sospeso». */
  note?: string;
  /** Drawn faded (suspended: its plan stands still). */
  faded?: boolean;
  model: ChartModel | null;
}

interface Props {
  lanes: ChartLane[];
  /** Under the title: the calc's name, or how many calcs. */
  label: string;
  /** The way back's word: «Calcolo», «Produzione». */
  backLabel: string;
  /** Over the chart: what a tap does. */
  hint: string;
  /** The «Adesso» line (else: when it was opened). */
  now?: Date;
  onBack: () => void;
  /** A tap on an order, a size or a pause of a lane. */
  onOpen: (lane: string, target: ChartTarget) => void;
  /** A tap on a lane's name. */
  onOpenLane?: (lane: string) => void;
  /** The company's chart: each calc's name over its lane, a calc taken off
   *  it, an order found by its number lit up. */
  filters?: boolean;
}

/**
 * «Grafico»: a calc on a time scale, in a box of its own — each order a
 * figure, its sizes in it (their groups framed), the pauses (their reason's
 * colour), the line's stops (hatched: nights, weekends, «Ferma fino a…»), the
 * blocks beside. The company's (Produzione): each calc in production a lane
 * of its own on the same scale. A long stretch with nothing made is drawn
 * short («≈» on the scale; it says how long it is). Down the page on a phone;
 * across too, from a tablet up.
 */
export default function ScheduleChart({
  lanes,
  label,
  backLabel,
  hint,
  now: nowProp,
  onBack,
  onOpen,
  onOpenLane,
  filters = false,
}: Props) {
  const { t, i18n } = useTranslation();
  const lang = i18n.resolvedLanguage ?? 'it';
  const units = { day: t('units.day'), hour: t('units.hour'), minute: t('units.minute') };
  const dur = (min: number) => formatDuration(min, units);
  const when = (d: Date) => {
    const p = formatDayParts(d, lang, true);
    return `${p.day} ${p.date} ${p.time}`;
  };
  /** A moment with its day: «lun 05:43». */
  const dayTime = (d: Date | number) => {
    const p = formatDayParts(new Date(d), lang, true);
    return `${p.day} ${p.time}`;
  };
  /** From when to when: «08:00 → 10:30»; over midnight, each with its day
   *  («lun 21:55 → mar 06:00»). */
  const fromTo = (a: Date, b: Date) =>
    a.toDateString() === b.toDateString()
      ? `${formatDayParts(a, lang, true).time} → ${formatDayParts(b, lang, true).time}`
      : `${dayTime(a)} → ${dayTime(b)}`;
  const [openedAt] = useState(() => new Date());
  const now = nowProp ?? openedAt;

  // The calcs taken off the chart (remembered on this device).
  const [hidden, setHidden] = useState<Set<string>>(() => {
    if (!filters) return new Set();
    try {
      return new Set(JSON.parse(localStorage.getItem(HIDDEN_KEY) ?? '[]') as string[]);
    } catch {
      return new Set();
    }
  });
  const drawable = useMemo(() => lanes.filter((l) => l.model), [lanes]);
  const shown = useMemo(
    () => drawable.filter((l) => !hidden.has(l.key)) as (ChartLane & { model: ChartModel })[],
    [drawable, hidden],
  );
  const toggleLane = (key: string) => {
    const next = new Set(hidden);
    if (next.has(key)) next.delete(key);
    else next.add(key);
    setHidden(next);
    try {
      // (the ones still in production)
      const keep = [...next].filter((k) => lanes.some((l) => l.key === k));
      localStorage.setItem(HIDDEN_KEY, JSON.stringify(keep));
    } catch {
      /* ignore */
    }
  };
  const named = filters;

  // Across (from a tablet up, as last picked) or down the page.
  const wide = useMediaQuery('(min-width: 640px)');
  const [across, setAcross] = useState(() => {
    try {
      return localStorage.getItem(ORIENT_KEY) !== 'v';
    } catch {
      return true;
    }
  });
  const horizontal = wide && across;
  const pickOrientation = (h: boolean) => {
    setAcross(h);
    try {
      localStorage.setItem(ORIENT_KEY, h ? 'h' : 'v');
    } catch {
      /* ignore */
    }
  };

  // The first scale: the shortest thing made wide enough for its words
  // (across: a size's measure; down: its lines).
  const [zoom, setZoom] = useState(() => {
    const spans = lanes.flatMap((l) =>
      (l.model?.pieces ?? []).flatMap((p) =>
        p.sections.length > 0 ? p.sections.map((s) => [s.start, s.end]) : [[p.start, p.end]],
      ),
    );
    const shortest = Math.min(
      ...spans.map(([s, e]) => (e.getTime() - s.getTime()) / 60_000).filter((m) => m > 0),
    );
    const want = Number.isFinite(shortest) ? ((horizontal ? 72 : 40) * 60) / shortest : 48;
    const i = ZOOM.findIndex((z) => z >= want);
    // Across, a short calc: as wide as the screen.
    const models = lanes.flatMap((l) => (l.model ? [l.model] : []));
    const hours =
      models.length > 0
        ? (Math.max(...models.map((m) => m.end.getTime())) -
            Math.min(...models.map((m) => m.start.getTime()))) /
          3_600_000
        : 0;
    const room = Math.min(window.innerWidth, 1152) - 64;
    const fit = horizontal && hours > 0 ? ZOOM.findLastIndex((z) => hours * z <= room) : -1;
    return Math.min(Math.max(i < 0 ? ZOOM.length - 1 : i, fit, 1), ZOOM.length - 2);
  });
  const pxPerHour = ZOOM[zoom];

  // One scale for all the lanes shown.
  const range = useMemo(() => {
    if (shown.length === 0) return null;
    return {
      start: new Date(Math.min(...shown.map((l) => l.model.start.getTime()))),
      end: new Date(Math.max(...shown.map((l) => l.model.end.getTime()))),
    };
  }, [shown]);
  const axis = useMemo(() => {
    if (!range) return null;
    const marks = shown.flatMap(({ model: m }) => [
      ...m.pauses.flatMap((p) => [p.start, p.end]),
      ...m.stops.flatMap((s) => [s.start, s.end]),
    ]);
    // (across: room for its words in a squeezed stop)
    const cap = Math.max(horizontal ? 104 : 64, pxPerHour);
    return chartAxis(range.start, range.end, shown.flatMap((l) => l.model.busy), marks, pxPerHour, cap);
  }, [range, shown, pxPerHour, horizontal]);
  const step = STEPS.find((m) => (m / 60) * pxPerHour >= (horizontal ? 56 : 40)) ?? 1440;
  const ticks = useMemo(() => (axis ? chartTicks(axis, step) : []), [axis, step]);
  // The days, each where it is on the scale (the first from the scale's
  // start, the last to its end).
  const days = useMemo(() => {
    if (!range || !axis) return [];
    const out: { at: number; p0: number; p1: number }[] = [];
    const d = new Date(range.start);
    d.setHours(0, 0, 0, 0);
    while (d.getTime() < range.end.getTime()) {
      const at = d.getTime();
      d.setDate(d.getDate() + 1);
      out.push({
        at,
        p0: out.length === 0 ? 0 : PAD + axis.pos(at),
        p1: d.getTime() >= range.end.getTime() ? axis.length + 2 * PAD : PAD + axis.pos(d),
      });
    }
    return out;
  }, [range, axis]);

  // An order found by its number: lit up, the rest faded; ‹ › go through them.
  const [query, setQuery] = useState('');
  const [cur, setCur] = useState(0);
  const words = useMemo(() => (filters ? searchWords(query) : []), [filters, query]);
  const searching = words.length > 0;
  const matches = useMemo(
    () =>
      searching
        ? shown
            .flatMap((l) =>
              l.model.pieces
                .filter(
                  (p) =>
                    !(p.part && p.part.k > 1) &&
                    !!p.orderNumber &&
                    matchesAll(normalizeText(p.orderNumber), words),
                )
                .map((p) => ({ lane: l.key, piece: p })),
            )
            .sort((a, b) => a.piece.start.getTime() - b.piece.start.getTime())
        : [],
    [searching, shown, words],
  );
  const lit = useMemo(() => new Set(matches.map((m) => `${m.lane}|${m.piece.orderId}`)), [matches]);
  const at = matches.length > 0 ? Math.min(cur, matches.length - 1) : -1;

  // The chart's box: its scroll is the chart's.
  const pageRef = useRef<HTMLDivElement>(null);
  const scrollerRef = useRef<HTMLDivElement | null>(null);
  // How wide the box is (down the page: how much room an order has).
  const [boxW, setBoxW] = useState(() => Math.min(window.innerWidth, 1152) - 32);
  const boxRef = useCallback((el: HTMLDivElement | null) => {
    scrollerRef.current = el;
    if (!el || typeof ResizeObserver === 'undefined') return;
    const ro = new ResizeObserver(() => setBoxW(el.clientWidth));
    ro.observe(el);
    return () => {
      ro.disconnect();
      scrollerRef.current = null;
    };
  }, []);
  // What the names' row (down) / the scale's row (across) and the scale's
  // column (down) cover of the box.
  const top0 = horizontal ? H.axis : named ? V.head : 0;
  const left0 = horizontal ? 0 : V.axis;

  // Zooming keeps the moment in the middle of the box where it is.
  const anchorRef = useRef<number | null>(null);
  const middle = () => {
    const sc = scrollerRef.current;
    if (!sc || !axis) return null;
    const p = horizontal
      ? sc.scrollLeft + sc.clientWidth / 2
      : sc.scrollTop + (top0 + sc.clientHeight) / 2 - top0;
    return axis.time(p - PAD);
  };
  const changeZoom = (by: number) => {
    anchorRef.current = middle();
    setZoom((z) => Math.min(Math.max(z + by, 0), ZOOM.length - 1));
  };
  const showMoment = (ms: number) => {
    const sc = scrollerRef.current;
    if (!sc || !axis) return;
    const p = PAD + axis.pos(ms);
    if (horizontal) sc.scrollTo({ left: p - sc.clientWidth / 2 });
    else sc.scrollTo({ top: top0 + p - (top0 + sc.clientHeight) / 2 });
  };
  /** An element of the chart in the middle of the box (its start, when it's
   *  longer than the box), flashed. */
  const bringIn = (el: HTMLElement) => {
    const sc = scrollerRef.current;
    if (!sc) return;
    const box = sc.getBoundingClientRect();
    const r = el.getBoundingClientRect();
    const x = r.left - box.left - sc.clientLeft + sc.scrollLeft - left0;
    const y = r.top - box.top - sc.clientTop + sc.scrollTop - top0;
    sc.scrollTo({
      left: x - Math.max(0, (sc.clientWidth - left0 - r.width) / 2),
      top: y - Math.max(0, (sc.clientHeight - top0 - r.height) / 2),
      behavior: 'smooth',
    });
    flashJump(el);
  };
  const showMatch = (i: number) => {
    const m = matches[i];
    const el = m
      ? scrollerRef.current?.querySelector<HTMLElement>(
          `[data-chart="${CSS.escape(`${m.lane}|${m.piece.key}`)}"]`,
        )
      : null;
    if (el) bringIn(el);
  };
  const goTo = (i: number) => {
    if (matches.length === 0) return;
    const k = (i + matches.length) % matches.length;
    setCur(k);
    showMatch(k);
  };

  // Opened: the page on the chart (what's over it out of view); the chart on
  // now, when it runs through it, else on its start — and so when turned.
  const nowIn =
    !!range && now.getTime() > range.start.getTime() + 60_000 && now < range.end;
  useLayoutEffect(() => {
    const page = pageRef.current;
    if (page) window.scrollTo({ top: page.getBoundingClientRect().top + window.scrollY });
  }, []);
  useLayoutEffect(() => {
    if (nowIn) showMoment(now.getTime());
    else scrollerRef.current?.scrollTo({ left: 0, top: 0 });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [horizontal]);
  useLayoutEffect(() => {
    const ms = anchorRef.current;
    anchorRef.current = null;
    if (ms != null) showMoment(ms);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [zoom]);
  // A number typed: on the first order found.
  useLayoutEffect(() => {
    showMatch(0);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [query]);

  // What a tap leads to, by the element's key (`lane|key`).
  const targets = useMemo(() => {
    const map = new Map<string, { lane: string; target: ChartTarget }>();
    for (const l of shown) {
      const put = (key: string, target: ChartTarget) =>
        map.set(`${l.key}|${key}`, { lane: l.key, target });
      for (const p of l.model.pieces) {
        const order = { orderId: p.orderId, formIdx: p.formIdx };
        put(p.key, { kind: 'order', ...order });
        for (const s of p.sections) {
          put(`${p.key}:${s.sizeIdx}`, { kind: 'size', ...order, sizeIdx: s.sizeIdx });
        }
      }
      for (const q of l.model.pauses) put(q.key, q.target);
    }
    return map;
  }, [shown]);
  const openAt = (el: Element) => {
    const key = el.closest<HTMLElement>('[data-chart]')?.dataset.chart;
    const hit = key ? targets.get(key) : undefined;
    if (hit) onOpen(hit.lane, hit.target);
  };
  const onClick = (e: ReactMouseEvent<HTMLDivElement>) => openAt(e.target as Element);
  const onKeyDown = (e: ReactKeyboardEvent<HTMLDivElement>) => {
    if (e.key !== 'Enter' && e.key !== ' ') return;
    const el = e.target as HTMLElement;
    if (!el.dataset.chart) return;
    e.preventDefault();
    openAt(el);
  };

  const toolbar = (
    <div className="no-print shrink-0 border-b border-neutral-200 bg-white">
      <div className="mx-auto flex max-w-6xl items-center gap-2 px-3 py-2 sm:px-4">
        <button
          type="button"
          onClick={onBack}
          className="shrink-0 rounded-md border border-neutral-300 bg-white px-2.5 py-1.5 text-sm font-medium text-ink shadow-sm transition hover:border-brand-500 hover:text-brand-600"
        >
          ← {backLabel}
        </button>
        <div className="min-w-0 flex-1">
          <h2 className="flex items-center gap-1.5 text-sm font-semibold text-ink sm:text-base">
            <GanttIcon className="h-4 w-4 shrink-0 text-brand-600" />
            {t('chart.title')}
          </h2>
          {label && <p className="truncate text-xs text-ink-soft">{label}</p>}
        </div>
        <div className="flex shrink-0 items-center rounded-md border border-neutral-300 bg-white shadow-sm">
          <button
            type="button"
            onClick={() => changeZoom(-1)}
            disabled={zoom === 0}
            title={t('chart.zoomOut')}
            aria-label={t('chart.zoomOut')}
            className="flex h-8 w-8 items-center justify-center text-ink-soft transition hover:text-ink disabled:opacity-40"
          >
            <MinusIcon className="h-4 w-4" />
          </button>
          <span aria-hidden className="h-5 w-px bg-neutral-200" />
          <button
            type="button"
            onClick={() => changeZoom(1)}
            disabled={zoom === ZOOM.length - 1}
            title={t('chart.zoomIn')}
            aria-label={t('chart.zoomIn')}
            className="flex h-8 w-8 items-center justify-center text-ink-soft transition hover:text-ink disabled:opacity-40"
          >
            <PlusIcon className="h-4 w-4" />
          </button>
        </div>
        {wide && (
          <div
            role="radiogroup"
            aria-label={t('chart.orientation')}
            className="flex shrink-0 items-center rounded-md border border-neutral-300 bg-white p-0.5 shadow-sm"
          >
            {[true, false].map((h) => (
              <button
                key={String(h)}
                type="button"
                role="radio"
                aria-checked={horizontal === h}
                onClick={() => pickOrientation(h)}
                title={t(h ? 'chart.horizontal' : 'chart.vertical')}
                aria-label={t(h ? 'chart.horizontal' : 'chart.vertical')}
                className={`flex h-7 w-8 items-center justify-center rounded transition ${
                  horizontal === h ? 'bg-brand-600 text-white' : 'text-ink-soft hover:text-ink'
                }`}
              >
                <GanttIcon className={`h-4 w-4 ${h ? '' : 'rotate-90'}`} />
              </button>
            ))}
          </div>
        )}
      </div>
    </div>
  );

  // The company's: an order's number to find; each calc on / off the chart.
  const filterBar = filters && drawable.length > 0 && (
    <div className="no-print mx-auto flex w-full max-w-6xl shrink-0 flex-wrap items-center gap-2 px-3 pt-2 sm:px-4">
      <div className="flex h-9 min-w-0 flex-1 basis-56 items-center gap-1 rounded-md border border-neutral-300 bg-white pl-2 shadow-sm focus-within:border-brand-500 focus-within:ring-2 focus-within:ring-brand-100">
        <HashIcon className="h-4 w-4 shrink-0 text-ink-soft" />
        <input
          type="search"
          value={query}
          onChange={(e) => {
            setQuery(e.target.value);
            setCur(0);
          }}
          onKeyDown={(e) => {
            if (e.key === 'Enter') {
              e.preventDefault();
              goTo(at + 1);
            } else if (e.key === 'Escape' && query) {
              e.stopPropagation();
              setQuery('');
            }
          }}
          placeholder={t('chart.findOrder')}
          aria-label={t('chart.findOrder')}
          enterKeyHint="search"
          autoComplete="off"
          className="h-full min-w-0 flex-1 bg-transparent text-base text-ink outline-none placeholder:text-ink-soft/70 sm:text-sm [&::-webkit-search-cancel-button]:hidden"
        />
        {searching && (
          <>
            <span
              aria-live="polite"
              className={`shrink-0 px-1 text-xs tabular-nums ${matches.length ? 'text-ink-soft' : 'text-danger'}`}
            >
              {matches.length ? `${at + 1}/${matches.length}` : t('chart.noMatch')}
            </span>
            {matches.length > 1 && (
              <>
                <button
                  type="button"
                  onClick={() => goTo(at - 1)}
                  title={t('chart.prev')}
                  aria-label={t('chart.prev')}
                  className="flex h-8 w-7 shrink-0 items-center justify-center text-base text-ink-soft transition hover:text-ink"
                >
                  ‹
                </button>
                <button
                  type="button"
                  onClick={() => goTo(at + 1)}
                  title={t('chart.next')}
                  aria-label={t('chart.next')}
                  className="flex h-8 w-7 shrink-0 items-center justify-center text-base text-ink-soft transition hover:text-ink"
                >
                  ›
                </button>
              </>
            )}
            <button
              type="button"
              onClick={() => setQuery('')}
              title={t('chart.clear')}
              aria-label={t('chart.clear')}
              className="flex h-8 w-8 shrink-0 items-center justify-center text-ink-soft transition hover:text-ink"
            >
              <CloseIcon className="h-3.5 w-3.5" />
            </button>
          </>
        )}
      </div>
      {drawable.length > 1 && (
        <div
          role="group"
          aria-label={t('chart.calcs')}
          className="-mx-3 flex w-[calc(100%+1.5rem)] gap-1.5 overflow-x-auto px-3 pb-0.5 sm:mx-0 sm:w-auto sm:flex-wrap sm:overflow-visible sm:px-0 sm:pb-0"
        >
          {drawable.map((l) => {
            const on = !hidden.has(l.key);
            return (
              <button
                key={l.key}
                type="button"
                aria-pressed={on}
                onClick={() => toggleLane(l.key)}
                title={`${l.label ?? ''} — ${t(on ? 'chart.hideCalc' : 'chart.showCalc')}`}
                className={`inline-flex h-8 max-w-[13rem] shrink-0 items-center gap-1.5 rounded-full border px-2.5 text-xs font-medium transition ${
                  on
                    ? 'border-brand-300 bg-brand-50 text-brand-800 hover:border-brand-500'
                    : 'border-neutral-300 bg-white text-ink-soft hover:border-neutral-400'
                }`}
              >
                <span
                  aria-hidden
                  className={`flex h-3.5 w-3.5 shrink-0 items-center justify-center rounded-full border ${
                    on ? 'border-brand-600 bg-brand-600 text-white' : 'border-neutral-400 bg-white'
                  }`}
                >
                  {on && <CheckIcon className="h-2.5 w-2.5" />}
                </span>
                <span className={`truncate ${on ? '' : 'line-through'}`}>{l.label}</span>
                {l.faded && <span aria-hidden>⏸</span>}
              </button>
            );
          })}
        </div>
      )}
    </div>
  );

  const page = (body: ReactNode, narrow = false) => (
    // The page's height: the box takes what's left of the screen.
    <div ref={pageRef} className="flex h-dvh flex-col">
      {toolbar}
      {filterBar}
      {body && (
        <div
          className={`mx-auto flex min-h-0 w-full flex-1 flex-col px-3 pt-2 pb-3 sm:px-4 ${
            narrow ? 'max-w-3xl' : 'max-w-6xl'
          }`}
        >
          {body}
        </div>
      )}
    </div>
  );

  if (!range || !axis) {
    return page(
      <p className="rounded-xl border border-dashed border-neutral-300 bg-white/50 px-4 py-10 text-center text-sm text-ink-soft">
        {t(drawable.length > 0 ? 'chart.noneShown' : 'chart.empty')}
      </p>,
      true,
    );
  }

  const P = (d: Date | number) => PAD + axis.pos(d);
  const length = axis.length + 2 * PAD;
  const L = horizontal ? H : V;
  const several = named && shown.length > 1;
  // Down the page: how wide a lane is (they share the box, each at least
  // V.lane wide).
  const laneW = several ? Math.max(V.lane, (boxW - V.axis) / shown.length) : boxW - V.axis;

  /** Where a lane's blocks and orders are across it. */
  const crossOf = (m: ChartModel) => {
    const hasBlocks = m.blocks.length > 0;
    const blockAt = L.gap;
    const mainAt = blockAt + (hasBlocks ? L.block + L.gap : 0);
    return { hasBlocks, blockAt, mainAt, crossEnd: horizontal ? mainAt + H.main : null };
  };
  type Cross = ReturnType<typeof crossOf>;

  /** How a lane's orders are drawn: across, their words over their sizes
   *  (`head` px of the figure); down the page, beside them (`side` px) —
   *  written down the lane (`strip`) when there's little room. */
  const lookOf = (m: ChartModel) => {
    const x = crossOf(m);
    if (horizontal) {
      // (a line more: what's made of the one on the line)
      return { x, head: 50, side: 0, strip: false };
    }
    const width = laneW - x.mainAt - V.gap;
    const strip = width < NARROW;
    return {
      x,
      head: 0,
      side: strip ? 34 : Math.round(Math.min(Math.max(width * 0.42, 100), 190)),
      strip,
    };
  };
  type Look = ReturnType<typeof lookOf>;

  /** A thing from `p0` to `p1` on the time, from `c0` to `c1` across its lane
   *  (null: to the lane's end), `inset` in from both sides across. */
  const place = (
    x: Cross,
    p0: number,
    p1: number,
    c0: number,
    c1: number | null,
    inset = 0,
  ): CSSProperties =>
    horizontal
      ? {
          left: p0,
          width: Math.max(p1 - p0, 1),
          top: c0 + inset,
          height: (c1 ?? x.crossEnd ?? 0) - c0 - 2 * inset,
        }
      : {
          top: p0,
          height: Math.max(p1 - p0, 1),
          left: c0 + inset,
          ...(c1 == null ? { right: V.gap + inset } : { width: c1 - c0 - 2 * inset }),
        };
  /** Room for a line of text along the time. */
  const fits = (len: number) => len >= (horizontal ? 44 : 15);
  const faint = searching ? 'opacity-30' : '';

  const sectionLabel = (s: ChartSection) => `${s.label} · ${dur(s.minutes)}`;
  const pieceTitle = (p: ChartPiece) =>
    [
      [`#${p.n}`, p.orderNumber, p.product].filter(Boolean).join(' · '),
      p.label,
      `${formatSpan(p.start, p.end)} · ${dur(p.minutes)}`,
      p.made ? `✓ ${t('chart.made', { time: dur(p.made.minutes) })}` : '',
    ]
      .filter(Boolean)
      .join('\n');

  /** Where the line stands still in an order (drawn long enough to see):
   *  the order is torn there. */
  const cutsOf = (p: ChartPiece, stops: ChartStop[]) =>
    stops
      .map((s) => ({
        a: Math.max(s.start.getTime(), p.start.getTime()),
        b: Math.min(s.end.getTime(), p.end.getTime()),
      }))
      .filter(({ a, b }) => b > a && P(b) - P(a) >= 4)
      .sort((u, v) => u.a - v.a);
  /** A torn edge's teeth: at the start (`before`) / the end (`after`) of a
   *  piece of an order, `teeth` of them across it. */
  const tornClip = (before: boolean, after: boolean, teeth: number) => {
    if (!before && !after) return undefined;
    const n = 2 * teeth;
    const at = (j: number) => `${((j / n) * 100).toFixed(2)}%`;
    const steps = (from: number, to: number) =>
      Array.from({ length: Math.abs(to - from) + 1 }, (_, i) => (from < to ? from + i : from - i));
    const pts = horizontal
      ? [
          // the end (right): down; the start (left): up
          ...(after
            ? steps(0, n).map((j) => `${j % 2 ? '100%' : `calc(100% - ${TEAR}px)`} ${at(j)}`)
            : ['100% 0%', '100% 100%']),
          ...(before ? steps(n, 0).map((j) => `${j % 2 ? '0px' : `${TEAR}px`} ${at(j)}`) : ['0% 100%', '0% 0%']),
        ]
      : [
          // the start (top): rightwards; the end (bottom): leftwards
          ...(before ? steps(0, n).map((j) => `${at(j)} ${j % 2 ? '0px' : `${TEAR}px`}`) : ['0% 0%', '100% 0%']),
          ...(after
            ? steps(n, 0).map((j) => `${at(j)} ${j % 2 ? '100%' : `calc(100% - ${TEAR}px)`}`)
            : ['100% 100%', '0% 100%']),
        ];
    return `polygon(${pts.join(', ')})`;
  };

  /** An order: a red figure (green, done), its sizes white boxes in it, each
   *  with its time; its number, product, from when to when over them (across)
   *  or beside them (down the page) — staying in view along a long one. Torn
   *  where the line stands still: a piece of it each side, the next saying
   *  when it goes on. */
  const piece = (lane: string, look: Look, p: ChartPiece, stops: ChartStop[]) => {
    const { x } = look;
    const found = searching && lit.has(`${lane}|${p.orderId}`);
    const made = p.made ? `✓ ${t('chart.made', { time: dur(p.made.minutes) })}` : '';
    const ms = (d: Date) => d.getTime();

    // Its pieces: between the stops.
    const parts: { f0: number; f1: number }[] = [];
    let from = ms(p.start);
    for (const c of cutsOf(p, stops)) {
      if (c.a > from) parts.push({ f0: from, f1: c.a });
      from = Math.max(from, c.b);
    }
    if (ms(p.end) > from) parts.push({ f0: from, f1: ms(p.end) });
    if (parts.length === 0) parts.push({ f0: ms(p.start), f1: ms(p.end) });
    const teeth = horizontal ? 8 : Math.max(6, Math.round((laneW - x.mainAt - V.gap) / 14));

    const badge = (
      <span
        className={`shrink-0 rounded px-1 text-[10px] leading-4 font-bold ${
          found ? 'bg-amber-300 text-ink' : p.done ? 'bg-white text-success' : 'bg-white text-brand-700'
        }`}
      >
        {p.done ? '✓' : ''}#{p.n}
        {p.part && ` ${t('chart.part', p.part)}`}
      </span>
    );
    const number =
      p.orderNumber &&
      (found ? <mark className="rounded-sm bg-amber-300 px-0.5 text-ink">{p.orderNumber}</mark> : p.orderNumber);
    // When it starts and ends (each with its day), how long it's made for.
    const startsAt = t('chart.from', { when: dayTime(p.start) });
    const endsAt = t('chart.to', { when: dayTime(p.end) });
    const range = `${startsAt} → ${endsAt}`;
    const work = t('chart.work', { time: dur(p.minutes) });
    // Its number and product in a line.
    const title = (
      <div className="flex min-w-0 items-center gap-1 leading-4">
        {badge}
        <span className="truncate text-[12px] sm:text-[13px]">
          {number && <span className="font-bold">{number}</span>}
          {number && p.product && ' · '}
          {p.product && <span className="font-medium text-white/90">{p.product}</span>}
        </span>
      </div>
    );
    const line = (text: string, strong = false) => (
      <div
        className={`truncate text-[11px] leading-[14px] tabular-nums ${strong ? 'font-semibold' : 'text-white/90'}`}
      >
        {text}
      </div>
    );

    return parts.map(({ f0, f1 }, k) => {
      const before = k > 0;
      const after = k < parts.length - 1;
      const p0 = P(f0);
      const p1 = P(f1);
      // (a gap between two orders' figures; none where it's torn)
      const g = Math.min(FIG_GAP / 2, (p1 - p0) / 4);
      const o0 = p0 + (before ? 0 : g);
      const len = p1 - (after ? 0 : g) - o0;
      /** Where a moment is in the figure. */
      const at = (d: Date | number) => P(d) - o0;
      // Its sizes in this piece.
      const secs = p.sections.flatMap((s) => {
        const a = Math.max(ms(s.start), f0);
        const b = Math.min(ms(s.end), f1);
        return b > a ? [{ s, a, b, cut: a > ms(s.start) || b < ms(s.end) }] : [];
      });
      // Its size groups, each a frame round its sizes.
      const frames: (typeof secs)[] = [];
      for (const c of secs) {
        const last = frames[frames.length - 1];
        if (c.s.group && last && last[0].s.group === c.s.group) last.push(c);
        else if (c.s.group) frames.push([c]);
        else frames.push([]);
      }
      // What's made of it, in this piece.
      const ma = p.made ? Math.max(ms(p.made.start), f0) : 0;
      const mb = p.made ? Math.min(ms(p.made.end), f1) : 0;
      const madeHere = p.made && mb > ma ? { a: Math.max(at(ma), 0), b: Math.min(at(mb), len) } : null;

      /** A size's white box from `a` to `b` in the figure: as many of its
       *  words as it has room for (`words(lines)`). */
      const sizeBox = (
        key: string | number,
        a: number,
        b: number,
        words: (lines: number) => string[],
        opts: { chart?: string; title?: string; fill?: string } = {},
      ) => {
        const c0 = Math.max(a + 1.5, before ? INSET + TEAR : INSET);
        const c1 = Math.max(Math.min(b - 1.5, len - (after ? INSET + TEAR : INSET)), c0 + 1);
        const tall = horizontal ? H.main - look.head - INSET : c1 - c0;
        const lines = horizontal && c1 - c0 < 18 ? [] : words(Math.floor((tall - 3) / 13));
        return (
          <div
            key={key}
            data-chart={opts.chart}
            role={opts.chart ? 'button' : undefined}
            tabIndex={opts.chart ? 0 : undefined}
            title={opts.title}
            className={`absolute overflow-clip rounded px-1 pt-0.5 ${opts.fill || 'bg-white'} ${
              opts.chart ? 'hover:bg-brand-50 focus-visible:bg-brand-50 focus-visible:outline-none' : ''
            }`}
            style={
              horizontal
                ? { left: c0, width: c1 - c0, top: look.head, bottom: INSET }
                : { top: c0, height: c1 - c0, left: look.side, right: INSET }
            }
          >
            {lines.length > 0 && (
              // (staying in view along a long one)
              <div
                className={horizontal ? 'sticky left-0 w-max max-w-full' : 'sticky'}
                style={horizontal ? undefined : { top: top0 + 2 }}
              >
                {lines.map((w, j) => (
                  <div
                    key={j}
                    className={`truncate leading-[13px] ${
                      j === 0
                        ? 'text-[11px] font-semibold text-ink'
                        : 'text-[10px] text-ink-soft tabular-nums sm:text-[11px]'
                    }`}
                  >
                    {w}
                  </div>
                ))}
              </div>
            )}
          </div>
        );
      };
      /** A size's words: its measure, from when to when, how long (of it in
       *  this piece, when it's torn). */
      const sizeWords = (c: { label: string; minutes: number; a: number; b: number; cut: boolean }) =>
        (lines: number) => {
          const span = fromTo(new Date(c.a), new Date(c.b));
          const long = dur(c.cut ? (c.b - c.a) / 60_000 : c.minutes);
          if (horizontal || look.strip || lines >= 3) {
            return [c.label, span, t('chart.work', { time: long })].slice(0, Math.max(lines, 0));
          }
          return lines === 2
            ? [`${c.label} · ${long}`, span]
            : lines === 1
              ? [`${c.label} · ${long}`]
              : [];
        };

      const torn = before || after;
      // Its words: all of them on its first piece; on the next, when it
      // starts again, until when (its end, on the last).
      const restarts = `↳ ${t('chart.restarts', { when: dayTime(f0) })}`;
      const until = `→ ${after ? dayTime(f1) : t('chart.to', { when: dayTime(f1) })}`;
      const goesOn = `${restarts} ${until}`;
      let words: ReactNode;
      if (horizontal) {
        words = (
          <div
            className="sticky left-0 w-max max-w-full px-1.5 pt-1 text-white"
            style={before ? { marginLeft: TEAR } : undefined}
          >
            {title}
            {line(before ? goesOn : range)}
            {!before && line(made ? `${work} · ${made}` : work, !!made)}
          </div>
        );
      } else if (look.strip) {
        // Little room across: written along the lane, read from below (as the
        // days' and the blocks' names).
        words = len >= 24 && (
          <div
            className="absolute bottom-0 left-0 overflow-clip"
            style={{ width: look.side, top: before ? TEAR : 0 }}
          >
            <div
              className="sticky max-h-full px-px py-1 text-white"
              style={{ top: top0, writingMode: 'vertical-rl', transform: 'rotate(180deg)' }}
            >
              {title}
              {line(before ? goesOn : `${range} · ${work}${p.made ? ` · ✓ ${dur(p.made.minutes)}` : ''}`)}
            </div>
          </div>
        );
      } else {
        // Beside its sizes, a line under another — as many as it has room for.
        const rows: [number, ReactNode][] = [
          [
            16,
            <div className="flex min-w-0 items-center gap-1 leading-4">
              {badge}
              <span className="truncate text-[13px] font-bold">{p.orderNumber ? number : p.product}</span>
            </div>,
          ],
          ...((before
            ? [
                [14, line(restarts)],
                [14, line(until)],
              ]
            : [
                ...(p.orderNumber && p.product
                  ? [[14, <div className="truncate text-[11px] leading-[14px] font-medium">{p.product}</div>]]
                  : []),
                [14, line(startsAt)],
                [14, line(endsAt)],
                // (in two lines, when it's narrow)
                [28, <div className="text-[11px] leading-[14px] text-white/90">{work}</div>],
                ...(made ? [[28, <div className="text-[11px] leading-[14px] font-semibold">{made}</div>]] : []),
              ]) as [number, ReactNode][]),
        ];
        let room = len - 6 - (before ? TEAR : 0);
        const fit: ReactNode[] = [];
        for (const [h, el] of rows) {
          if (h > room) break;
          room -= h;
          fit.push(el);
        }
        words = fit.length > 0 && (
          <div className="absolute bottom-0 left-0" style={{ width: look.side, top: before ? TEAR : 0 }}>
            <div className="sticky px-1.5 pt-1 text-white" style={{ top: top0 }}>
              {fit.map((el, j) => (
                <Fragment key={j}>{el}</Fragment>
              ))}
            </div>
          </div>
        );
      }

      return (
        <div
          key={k === 0 ? p.key : `${p.key}#${k}`}
          data-chart={`${lane}|${p.key}`}
          role="button"
          tabIndex={0}
          title={pieceTitle(p)}
          className={`absolute cursor-pointer overflow-clip rounded-md transition focus-visible:ring-2 focus-visible:ring-brand-300 focus-visible:outline-none ${
            torn ? '' : 'shadow-sm hover:shadow-md'
          } ${p.done ? 'bg-success hover:brightness-110' : 'bg-brand-600 hover:bg-brand-700'} ${
            found ? 'z-[2] ring-[3px] ring-amber-400' : ''
          } ${searching && !found ? 'opacity-30' : ''}`}
          style={{
            ...place(x, o0, o0 + len, x.mainAt, x.crossEnd),
            clipPath: tornClip(before, after, teeth),
          }}
        >
          {/* What's made of it already: green. */}
          {madeHere && (
            <div
              aria-hidden
              className="pointer-events-none absolute bg-success"
              style={
                horizontal
                  ? { left: madeHere.a, width: madeHere.b - madeHere.a, top: 0, bottom: 0 }
                  : { top: madeHere.a, height: madeHere.b - madeHere.a, left: 0, right: 0 }
              }
            />
          )}
          {/* Its size groups: their sizes framed together. */}
          {frames.map((f) => {
            if (f.length === 0) return null;
            const a = Math.max(at(f[0].a), 0.5);
            const b = Math.min(at(f[f.length - 1].b), len - 0.5);
            return (
              <div
                key={`g${f[0].s.sizeIdx}`}
                aria-hidden
                className="pointer-events-none absolute rounded border border-dashed border-white bg-white/45"
                style={
                  horizontal
                    ? { left: a, width: b - a, top: look.head - INSET, bottom: 0.5 }
                    : { top: a, height: b - a, left: look.side - INSET, right: 0.5 }
                }
              />
            );
          })}
          {p.sections.length > 0
            ? secs.map((c) =>
                sizeBox(c.s.sizeIdx, at(c.a), at(c.b), sizeWords({ ...c, label: c.s.label, minutes: c.s.minutes }), {
                  chart: `${lane}|${p.key}:${c.s.sizeIdx}`,
                  title: `${sectionLabel(c.s)}\n${formatSpan(c.s.start, c.s.end)}`,
                  fill: c.s.group ? GROUP_FILL[p.groupFill ?? 0] : '',
                }),
              )
            : // (one size: its time in each piece, when it's torn — the order's
              // own say the rest)
              sizeBox(
                'one',
                0,
                len,
                torn
                  ? sizeWords({ label: p.label, minutes: p.minutes, a: f0, b: f1, cut: true })
                  : (lines) => (lines >= 1 ? [p.label] : []),
              )}
          {madeHere && (
            <div
              aria-hidden
              className="pointer-events-none absolute bg-success/20"
              style={
                horizontal
                  ? { left: madeHere.a, width: madeHere.b - madeHere.a, top: look.head, bottom: 0 }
                  : { top: madeHere.a, height: madeHere.b - madeHere.a, left: look.side, right: 0 }
              }
            />
          )}
          {words}
          {/* Found and torn (no ring round its teeth): framed inside. */}
          {found && torn && (
            <div aria-hidden className="pointer-events-none absolute inset-0 rounded-md border-[3px] border-amber-400" />
          )}
        </div>
      );
    });
  };

  /** A lane's blocks, orders, pauses and stops. */
  const laneBody = (l: ChartLane & { model: ChartModel }) => {
    const m = l.model;
    const look = lookOf(m);
    const { x } = look;
    return (
      <>
        {/* The blocks, beside the orders. */}
        {m.blocks.map((b) => (
          <div
            key={b.n}
            title={`${t('orders.block', { n: b.n })} · ${formatSpan(b.start, b.end)}`}
            className={`pointer-events-none absolute flex overflow-hidden rounded border border-neutral-300 bg-neutral-100 text-[10px] font-semibold whitespace-nowrap text-ink-soft ${
              horizontal ? 'items-center px-2' : 'flex-col items-center py-2'
            } ${faint}`}
            style={place(x, P(b.start), P(b.end), x.blockAt, x.blockAt + L.block)}
          >
            <span style={horizontal ? undefined : { writingMode: 'vertical-rl', transform: 'rotate(180deg)' }}>
              {t('orders.block', { n: b.n })}
            </span>
          </div>
        ))}

        {m.pieces.map((p) => piece(l.key, look, p, m.stops))}

        {/* An order torn by a stop: a dashed line from a piece of it to the
            next, across the stop. */}
        {m.pieces.flatMap((p) =>
          cutsOf(p, m.stops).map((c) => {
            const color = p.done ? 'var(--color-success)' : 'var(--color-brand-600)';
            const off = searching && !lit.has(`${l.key}|${p.orderId}`);
            return (
              <div
                key={`link:${p.key}:${c.a}`}
                aria-hidden
                className={`pointer-events-none absolute ${off ? 'opacity-30' : ''}`}
                style={
                  horizontal
                    ? {
                        left: P(c.a),
                        width: P(c.b) - P(c.a),
                        top: x.mainAt + H.main / 2 - 1,
                        borderTop: `2px dashed ${color}`,
                      }
                    : {
                        top: P(c.a),
                        height: P(c.b) - P(c.a),
                        left: `calc(50% + ${(x.mainAt - V.gap) / 2 - 1}px)`,
                        borderLeft: `2px dashed ${color}`,
                      }
                }
              />
            );
          }),
        )}

        {/* The pauses: between two orders, or in one (between its sizes). */}
        {m.pauses.map((q) => {
          const hex = pauseColorHex(q.reason?.color);
          const p0 = P(q.start);
          const p1 = P(q.end);
          const name = q.reason?.name ?? t(q.inOrder ? 'results.sizePause' : 'results.pause');
          const howLong = q.until ? t('chart.until', { when: when(q.end) }) : fmtPause(q.minutes);
          return (
            <div
              key={q.key}
              data-chart={`${l.key}|${q.key}`}
              role="button"
              tabIndex={0}
              title={`⏸ ${name} · ${howLong}\n${formatSpan(q.start, q.end)}`}
              className={`absolute flex cursor-pointer items-center gap-1 overflow-hidden rounded border border-dashed px-1.5 text-[10px] leading-3 text-ink transition hover:brightness-95 focus-visible:ring-2 focus-visible:ring-brand-300 focus-visible:outline-none sm:text-[11px] ${faint}`}
              style={{
                // (in an order: over its sizes, beside its words)
                ...(!q.inOrder
                  ? place(x, p0, p1, x.mainAt, x.crossEnd)
                  : horizontal
                    ? place(x, p0, p1, x.mainAt + look.head, (x.crossEnd ?? 0) - INSET)
                    : place(x, p0, p1, x.mainAt + look.side - INSET, null, INSET)),
                backgroundColor: '#fff',
                backgroundImage: `linear-gradient(${hex}26, ${hex}26)`,
                borderColor: `${hex}aa`,
              }}
            >
              {fits(p1 - p0) && (
                <>
                  <span aria-hidden className="h-2 w-2 shrink-0 rounded-full" style={{ backgroundColor: hex }} />
                  <span className="truncate">
                    {name} · {howLong}
                  </span>
                </>
              )}
            </div>
          );
        })}

        {/* The line standing still: a hatched band across the lane, edged
            dark, the orders torn by it; when it starts again on it. */}
        {m.stops.map((s) => {
          const hex = s.hold ? pauseColorHex(s.hold.reason?.color) : '#475569';
          const p0 = P(s.start);
          const p1 = P(s.end);
          const minutes = (s.end.getTime() - s.start.getTime()) / 60_000;
          const what = s.hold
            ? `⏹ ${s.hold.reason?.name ?? t('chart.stop')}`
            : `⏸ ${t('chart.stop')}`;
          const edge = `2px solid ${hex}`;
          return (
            <div
              key={s.key}
              title={`${what} · ${dur(minutes)}\n${formatSpan(s.start, s.end)}`}
              className={`pointer-events-none absolute flex items-center justify-center overflow-hidden px-0.5 text-center text-[10px] leading-3 sm:text-[11px] ${faint}`}
              style={{
                ...place(x, p0, p1, x.hasBlocks ? x.blockAt : x.mainAt, x.crossEnd),
                ...(horizontal ? { borderLeft: edge, borderRight: edge } : { borderTop: edge, borderBottom: edge }),
                backgroundImage: `repeating-linear-gradient(135deg, ${hex}40 0 6px, ${hex}14 6px 12px)`,
              }}
            >
              {(horizontal ? p1 - p0 >= 48 : p1 - p0 >= 30) && (
                <span
                  className="max-w-full truncate rounded px-1.5 py-0.5 text-white shadow-sm"
                  style={{ backgroundColor: hex }}
                >
                  <span className="font-semibold">{what}</span> · {dur(minutes)}
                  <span className="block truncate">{t('chart.restarts', { when: dayTime(s.end) })}</span>
                </span>
              )}
            </div>
          );
        })}
      </>
    );
  };

  /** A calc's name over its lane: a tap opens it. */
  const laneName = (l: ChartLane) => (
    <button
      type="button"
      onClick={() => onOpenLane?.(l.key)}
      disabled={!onOpenLane}
      title={onOpenLane ? `${l.label ?? ''} — ${t('chart.openCalc')}` : l.label}
      className="flex min-w-0 items-center gap-1 text-left text-xs font-semibold text-ink transition enabled:hover:text-brand-700"
    >
      <span className="truncate">{l.label || '—'}</span>
      {l.note && (
        <span className="shrink-0 rounded bg-neutral-100 px-1 text-[10px] font-medium text-ink-soft">
          {l.note}
        </span>
      )}
      {onOpenLane && (
        <span aria-hidden className="shrink-0 text-ink-soft">
          ›
        </span>
      )}
    </button>
  );

  // The days: a band over the hours (across) / beside them, written down
  // (down the page); a day's name stays in view while it's on the screen,
  // the next one pushing it out.
  const dayBand = days.map((d, i) => {
    const room = d.p1 - d.p0;
    const parts = formatDayParts(new Date(d.at), lang, room < 140);
    const name = `${parts.day.charAt(0).toUpperCase()}${parts.day.slice(1)} ${parts.date}`;
    return (
      <div
        key={d.at}
        title={name}
        className={`absolute overflow-clip ${i % 2 ? 'bg-neutral-100' : 'bg-neutral-50'} ${
          i > 0 ? (horizontal ? 'border-l border-neutral-300' : 'border-t border-neutral-300') : ''
        }`}
        style={
          horizontal
            ? { left: d.p0, width: room, top: 0, height: DAY }
            : { top: d.p0, height: room, left: 0, width: DAY }
        }
      >
        {room >= 16 && (
          <div
            className="sticky w-max text-[11px] font-semibold whitespace-nowrap text-ink"
            style={
              horizontal
                ? { left: 0, padding: '0 6px', lineHeight: `${DAY}px` }
                : {
                    top: top0,
                    padding: '6px 0',
                    lineHeight: `${DAY}px`,
                    // (read from below, as the blocks' names)
                    writingMode: 'vertical-rl',
                    transform: 'rotate(180deg)',
                  }
            }
          >
            {room < 72 ? parts.date : name}
          </div>
        )}
      </div>
    );
  });

  // The scale: the days, under / beside them a line a tick; «≈» where it's
  // squeezed — in its own column / row, which stays in view.
  const scale = (
    <>
      {dayBand}
      {ticks.map((k) => (
        <Fragment key={k.at}>
          <div
            aria-hidden
            className={`pointer-events-none absolute ${k.day ? 'bg-neutral-300' : 'bg-neutral-200'}`}
            style={
              horizontal
                ? { left: P(k.at), width: 1, bottom: 0, height: 6 }
                : { top: P(k.at), height: 1, right: 0, width: 6 }
            }
          />
          <div
            className="pointer-events-none absolute text-[10px] leading-3 whitespace-nowrap text-ink-soft tabular-nums sm:text-[11px]"
            style={
              horizontal
                ? { left: P(k.at), top: DAY + 3, transform: 'translateX(-50%)', textAlign: 'center' }
                : {
                    top: P(k.at),
                    left: DAY,
                    width: V.axis - DAY - 8,
                    transform: 'translateY(-50%)',
                    textAlign: 'right',
                  }
            }
          >
            {formatDayParts(new Date(k.at), lang, true).time}
          </div>
        </Fragment>
      ))}
      {axis.spans
        .filter((s) => s.squeezed)
        .map((s) => (
          <div
            key={`sq${s.t0}`}
            aria-hidden
            className="pointer-events-none absolute flex items-center justify-center text-sm font-bold text-ink-soft"
            style={
              horizontal
                ? { left: PAD + s.p0, width: s.p1 - s.p0, top: DAY + 2, height: 16 }
                : { top: PAD + s.p0, height: s.p1 - s.p0, left: DAY, width: V.axis - DAY - 8 }
            }
          >
            ≈
          </div>
        ))}
      {nowIn && (
        <span
          className="pointer-events-none absolute z-[1] rounded bg-sky-600 px-1 text-[10px] leading-4 font-semibold whitespace-nowrap text-white"
          style={horizontal ? { left: P(now) + 2, bottom: 2 } : { left: DAY, top: P(now) - 7 }}
        >
          {t('chart.now')}
        </span>
      )}
    </>
  );
  // Across all the lanes: the ticks' lines, the days' (darker), now.
  const grid = (
    <>
      {ticks.map((k) => (
        <div
          key={k.at}
          aria-hidden
          className="pointer-events-none absolute bg-neutral-200/70"
          style={
            horizontal
              ? { left: P(k.at), width: 1, top: 0, bottom: 0 }
              : { top: P(k.at), height: 1, left: 0, right: 0 }
          }
        />
      ))}
      {days.slice(1).map((d) => (
        <div
          key={`d${d.at}`}
          aria-hidden
          className="pointer-events-none absolute bg-neutral-400/70"
          style={
            horizontal
              ? { left: d.p0, width: 1, top: 0, bottom: 0 }
              : { top: d.p0, height: 1, left: 0, right: 0 }
          }
        />
      ))}
    </>
  );
  // (blue: the orders are red)
  const nowLine = nowIn && (
    <div
      aria-hidden
      className="pointer-events-none absolute z-[3] bg-sky-600"
      style={
        horizontal
          ? { left: P(now), width: 2, top: 0, bottom: 0 }
          : { top: P(now), height: 2, left: 0, right: 0 }
      }
    />
  );

  const chart = horizontal ? (
    <div className="relative" style={{ width: length, minWidth: '100%' }}>
      <div className="sticky top-0 z-10 border-b border-neutral-200 bg-white" style={{ height: H.axis }}>
        {scale}
      </div>
      <div className="relative">
        {grid}
        {shown.map((l, k) => {
          const x = crossOf(l.model);
          return (
            <div key={l.key} className={k > 0 ? 'border-t border-neutral-200' : ''}>
              {named && (
                <div
                  className="sticky left-0 z-[4] flex w-max max-w-[18rem] items-center bg-white/90 px-2"
                  style={{ height: H.head }}
                >
                  {laneName(l)}
                </div>
              )}
              <div
                className={`relative ${l.faded ? 'opacity-60' : ''}`}
                style={{ height: (x.crossEnd ?? 0) + H.gap }}
              >
                {laneBody(l)}
              </div>
            </div>
          );
        })}
        {nowLine}
      </div>
    </div>
  ) : (
    <div className="relative" style={{ width: 'max-content', minWidth: '100%' }}>
      {named && (
        <div className="sticky top-0 z-20 flex border-b border-neutral-200 bg-white" style={{ height: V.head }}>
          <div className="sticky left-0 z-10 shrink-0 bg-white" style={{ width: V.axis }} />
          {shown.map((l, k) => (
            <div
              key={l.key}
              className={`flex min-w-0 items-center overflow-hidden px-1.5 ${k > 0 ? 'border-l border-neutral-200' : ''}`}
              // (as wide as the lane under it, whatever its name)
              style={{ flex: '1 0 auto', width: several ? V.lane : 0 }}
            >
              {laneName(l)}
            </div>
          ))}
        </div>
      )}
      <div className="flex">
        <div className="sticky left-0 z-10 shrink-0 bg-white" style={{ width: V.axis, height: length }}>
          {scale}
        </div>
        <div className="relative flex flex-1" style={{ height: length }}>
          {grid}
          {shown.map((l, k) => (
            <div
              key={l.key}
              className={`relative ${k > 0 ? 'border-l border-neutral-200' : ''} ${l.faded ? 'opacity-60' : ''}`}
              style={{ flex: '1 0 auto', width: several ? V.lane : 0 }}
            >
              {laneBody(l)}
            </div>
          ))}
          {nowLine}
        </div>
      </div>
    </div>
  );

  return page(
    <>
      <p className="no-print mb-2 shrink-0 text-xs text-ink-soft">
        {formatSpan(range.start, range.end)} · {hint}
      </p>
      <div
        ref={boxRef}
        onClick={onClick}
        onKeyDown={onKeyDown}
        className="relative min-h-0 overflow-auto overscroll-contain rounded-xl border border-neutral-200 bg-white shadow-sm select-none"
      >
        {chart}
      </div>
    </>,
    !horizontal && !several,
  );
}
