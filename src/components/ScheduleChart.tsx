import {
  Fragment,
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
const V = { axis: 60, block: 22, gap: 6, lane: 136, head: 30 };
// Across: the scale's row; in a lane the blocks, the gaps, the orders; a
// calc's name over its lane.
const H = { axis: 36, block: 22, gap: 6, main: 116, head: 24 };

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

  // The first scale: the shortest thing made a finger wide.
  const [zoom, setZoom] = useState(() => {
    const spans = lanes.flatMap((l) =>
      (l.model?.pieces ?? []).flatMap((p) =>
        p.sections.length > 0 ? p.sections.map((s) => [s.start, s.end]) : [[p.start, p.end]],
      ),
    );
    const shortest = Math.min(
      ...spans.map(([s, e]) => (e.getTime() - s.getTime()) / 60_000).filter((m) => m > 0),
    );
    const want = Number.isFinite(shortest) ? (28 * 60) / shortest : 48;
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
  const scrollerRef = useRef<HTMLDivElement>(null);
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
  // Lanes side by side, narrow: a figure's words one under the other.
  const compact = !horizontal && several;

  /** Where a lane's blocks and orders are across it. */
  const crossOf = (m: ChartModel) => {
    const hasBlocks = m.blocks.length > 0;
    const blockAt = L.gap;
    const mainAt = blockAt + (hasBlocks ? L.block + L.gap : 0);
    return { hasBlocks, blockAt, mainAt, crossEnd: horizontal ? mainAt + H.main : null };
  };
  type Cross = ReturnType<typeof crossOf>;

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

  const piece = (lane: string, x: Cross, p: ChartPiece) => {
    const p0 = P(p.start);
    const p1 = P(p.end);
    const len = p1 - p0;
    const found = searching && lit.has(`${lane}|${p.orderId}`);
    // Its size groups, each a frame round its sizes.
    const frames: ChartSection[][] = [];
    for (const s of p.sections) {
      const last = frames[frames.length - 1];
      if (s.group && last && last[0].group === s.group) last.push(s);
      else if (s.group) frames.push([s]);
      else frames.push([]);
    }
    return (
      <div
        key={p.key}
        data-chart={`${lane}|${p.key}`}
        role="button"
        tabIndex={0}
        title={pieceTitle(p)}
        className={`absolute cursor-pointer overflow-hidden rounded-md border-2 shadow-sm transition hover:shadow-md focus-visible:ring-2 focus-visible:ring-brand-300 focus-visible:outline-none ${
          found
            ? 'z-[2] border-amber-500 bg-amber-50 ring-2 ring-amber-300'
            : p.done
              ? 'border-success/50 bg-success/10'
              : 'border-brand-500 bg-white hover:border-brand-700'
        } ${searching && !found ? 'opacity-30' : ''}`}
        style={place(x, p0, p1, x.mainAt, x.crossEnd)}
      >
        {frames.map((f) =>
          f.length === 0 ? null : (
            <div
              key={`g${f[0].sizeIdx}`}
              title={f[0].groupTitle ?? t('orders.groupN', { n: f[0].group })}
              className={`pointer-events-none absolute rounded border border-dashed border-neutral-400 ${
                GROUP_FILL[p.groupFill ?? 0] ?? ''
              }`}
              style={
                horizontal
                  ? { left: P(f[0].start) - p0, width: P(f[f.length - 1].end) - P(f[0].start), top: 2, bottom: 2 }
                  : { top: P(f[0].start) - p0, height: P(f[f.length - 1].end) - P(f[0].start), left: 2, right: 2 }
              }
            />
          ),
        )}
        {p.made &&
          (() => {
            const m1 = P(p.made.end) - p0;
            // (its words: where no size's are — a plan followed to now is
            // made over its sizes; narrow, the figure's own come first)
            const said =
              fits(m1) &&
              !compact &&
              (p.sections.length === 0 || p.made.end <= p.sections[0].start);
            return (
              <div
                className={`pointer-events-none absolute flex bg-success/15 ${
                  horizontal ? 'items-end px-1 pb-0.5' : 'items-start justify-end px-1.5'
                }`}
                style={
                  horizontal
                    ? { left: 0, width: m1, top: 0, bottom: 0 }
                    : { top: 0, height: m1, left: 0, right: 0 }
                }
              >
                {said && (
                  <span className="truncate text-[10px] leading-4 font-medium text-success sm:text-[11px]">
                    ✓ {t('chart.made', { time: dur(p.made.minutes) })}
                  </span>
                )}
              </div>
            );
          })()}
        {p.sections.map((s, k) => {
          const s0 = P(s.start) - p0;
          const s1 = P(s.end) - p0;
          return (
            <div
              key={s.sizeIdx}
              data-chart={`${lane}|${p.key}:${s.sizeIdx}`}
              role="button"
              tabIndex={0}
              title={`${sectionLabel(s)}\n${formatSpan(s.start, s.end)}`}
              className={`absolute flex hover:bg-brand-50/70 focus-visible:bg-brand-50 focus-visible:outline-none ${
                k > 0 ? (horizontal ? 'border-l border-dashed border-brand-300' : 'border-t border-dashed border-brand-300') : ''
              } ${
                horizontal
                  ? 'items-end px-1 pb-0.5'
                  : compact
                    ? `items-start px-1 ${k === 0 ? 'pt-4' : ''}`
                    : 'items-start justify-end px-1.5'
              }`}
              style={
                horizontal
                  ? { left: s0, width: s1 - s0, top: 0, bottom: 0 }
                  : { top: s0, height: s1 - s0, left: 0, right: 0 }
              }
            >
              {fits(s1 - s0 - (compact && k === 0 ? 16 : 0)) && (
                <span className="truncate text-[10px] leading-4 text-ink-soft sm:text-[11px]">
                  {sectionLabel(s)}
                </span>
              )}
            </div>
          );
        })}
        {fits(len) && (
          // (a tap on it: the order — on the rest of a size, that size)
          <div
            className={`relative inline-flex min-w-0 items-center gap-1 px-1 pt-px align-top text-[11px] leading-4 ${
              horizontal || compact ? 'max-w-full' : 'max-w-[60%]'
            }`}
          >
            <span
              className={`shrink-0 rounded px-1 text-[10px] font-bold text-white ${
                found ? 'bg-amber-600' : p.done ? 'bg-success' : 'bg-brand-600'
              }`}
            >
              {p.done ? '✓' : ''}#{p.n}
              {p.part && ` ${t('chart.part', p.part)}`}
            </span>
            <span className="truncate font-semibold text-ink">
              {p.orderNumber &&
                (found ? (
                  <mark className="rounded-sm bg-amber-200 px-0.5 text-ink">{p.orderNumber}</mark>
                ) : (
                  p.orderNumber
                ))}
              {p.orderNumber && p.product && ' · '}
              {p.product}
              {!p.orderNumber && !p.product && p.label}
            </span>
          </div>
        )}
        {p.sections.length === 0 && (horizontal ? len >= 44 : len >= 34) && (
          <div
            className={`pointer-events-none truncate px-1.5 text-[10px] leading-4 text-ink-soft sm:text-[11px] ${
              horizontal ? 'absolute right-0 bottom-0.5' : ''
            }`}
            // (across: after what's made, which says so under it)
            style={horizontal ? { left: p.made ? P(p.made.end) - p0 : 0 } : undefined}
          >
            {[p.orderNumber || p.product ? p.label : '', dur(p.minutes)].filter(Boolean).join(' · ')}
          </div>
        )}
      </div>
    );
  };

  /** A lane's blocks, orders, pauses and stops. */
  const laneBody = (l: ChartLane & { model: ChartModel }) => {
    const m = l.model;
    const x = crossOf(m);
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

        {m.pieces.map((p) => piece(l.key, x, p))}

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
                ...place(x, p0, p1, x.mainAt, x.crossEnd, q.inOrder ? (horizontal ? 18 : 14) : 0),
                backgroundColor: `${hex}26`,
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

        {/* The line standing still: hatched over the orders. */}
        {m.stops.map((s) => {
          const hex = s.hold ? pauseColorHex(s.hold.reason?.color) : '#64748b';
          const p0 = P(s.start);
          const p1 = P(s.end);
          const minutes = (s.end.getTime() - s.start.getTime()) / 60_000;
          const what = s.hold
            ? `⏹ ${s.hold.reason?.name ?? t('chart.stop')}`
            : `⏸ ${t('chart.stop')}`;
          return (
            <div
              key={s.key}
              title={`${what} · ${dur(minutes)}\n${formatSpan(s.start, s.end)}`}
              className={`pointer-events-none absolute flex items-center justify-center overflow-hidden border-y border-dashed text-center text-[10px] leading-3 text-ink-soft sm:text-[11px] ${faint}`}
              style={{
                ...place(x, p0, p1, x.hasBlocks ? x.blockAt : x.mainAt, x.crossEnd),
                ...(horizontal
                  ? {
                      borderTop: 'none',
                      borderBottom: 'none',
                      borderLeft: `1px dashed ${hex}88`,
                      borderRight: `1px dashed ${hex}88`,
                    }
                  : { borderColor: `${hex}88` }),
                backgroundImage: `repeating-linear-gradient(135deg, ${hex}33 0 5px, ${hex}10 5px 10px)`,
              }}
            >
              {(horizontal ? p1 - p0 >= 44 : p1 - p0 >= 26) && (
                <span className="rounded bg-white/85 px-1 py-px">
                  <span className="font-semibold text-ink">{what}</span> · {dur(minutes)}
                  <span className="block">{t('chart.restarts', { when: when(s.end) })}</span>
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

  // The scale: a line a tick, the day on the first of each; «≈» where it's
  // squeezed — in its own column / row, which stays in view.
  const scale = (
    <>
      {ticks.map((k) => {
        const d = formatDayParts(new Date(k.at), lang, true);
        return (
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
                  ? { left: P(k.at), top: 2, transform: 'translateX(-50%)', textAlign: 'center' }
                  : { top: P(k.at), left: 0, width: V.axis - 8, transform: 'translateY(-50%)', textAlign: 'right' }
              }
            >
              {k.day && <span className="block font-semibold text-ink">{`${d.day} ${d.date}`}</span>}
              {d.time}
            </div>
          </Fragment>
        );
      })}
      {axis.spans
        .filter((s) => s.squeezed)
        .map((s) => (
          <div
            key={`sq${s.t0}`}
            aria-hidden
            className="pointer-events-none absolute flex items-center justify-center text-sm font-bold text-ink-soft"
            style={
              horizontal
                ? { left: PAD + s.p0, width: s.p1 - s.p0, top: 8, height: 20 }
                : { top: PAD + s.p0, height: s.p1 - s.p0, left: 0, width: V.axis - 8 }
            }
          >
            ≈
          </div>
        ))}
      {nowIn && (
        <span
          className="pointer-events-none absolute z-[1] rounded bg-brand-600 px-1 text-[10px] leading-4 font-semibold whitespace-nowrap text-white"
          style={horizontal ? { left: P(now) + 2, bottom: 2 } : { left: 0, top: P(now) - 7 }}
        >
          {t('chart.now')}
        </span>
      )}
    </>
  );
  // Across all the lanes: the ticks' lines, now.
  const grid = (
    <>
      {ticks.map((k) => (
        <div
          key={k.at}
          aria-hidden
          className={`pointer-events-none absolute ${k.day ? 'bg-neutral-300' : 'bg-neutral-200/70'}`}
          style={
            horizontal
              ? { left: P(k.at), width: 1, top: 0, bottom: 0 }
              : { top: P(k.at), height: 1, left: 0, right: 0 }
          }
        />
      ))}
    </>
  );
  const nowLine = nowIn && (
    <div
      aria-hidden
      className="pointer-events-none absolute z-[3] bg-brand-600"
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
        ref={scrollerRef}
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
