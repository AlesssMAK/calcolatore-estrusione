import {
  Fragment,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type CSSProperties,
  type KeyboardEvent as ReactKeyboardEvent,
  type MouseEvent as ReactMouseEvent,
} from 'react';
import { useTranslation } from 'react-i18next';
import { GanttIcon, MinusIcon, PlusIcon } from './ActionIcons';
import { useMediaQuery } from '../hooks/useMediaQuery';
import { fmtPause, pauseColorHex } from '../lib/pauseReasons';
import { resultNow } from '../utils/formTiming';
import type { ScheduleResult, ScheduledOrder } from '../types';
import {
  chartAxis,
  chartModel,
  chartTicks,
  type ChartPiece,
  type ChartSection,
  type ChartTarget,
} from '../utils/chartModel';
import { formatDayParts, formatDuration, formatSpan } from '../utils/format';

/** The scales, px an hour. */
const ZOOM = [12, 24, 48, 96, 192, 384];
/** The ticks' steps (minutes): the first leaving room for a label. */
const STEPS = [15, 30, 60, 120, 240, 360, 720, 1440];
const ORIENT_KEY = 'chart.orientation';
/** Room before the first moment and after the last (px). */
const PAD = 14;

// The lanes across the time: the scale, the blocks, the orders.
const V = { axis: 60, block: 22, gap: 6 };
const H = { axis: 36, block: 22, gap: 6, main: 116 };

/** A group's fill (Order.sizeGroupStyle.fill). */
const GROUP_FILL = ['', 'bg-pink-50', 'bg-amber-50', 'bg-green-50'];

interface Props {
  /** The orders in the form. */
  result: ScheduleResult;
  /** Those already made (their times as they ran). */
  completed: ScheduledOrder[];
  /** The calc's name. */
  label: string;
  onBack: () => void;
  /** A tap on an order, a size or a pause: it in the form (a completed
   *  order: its result). */
  onOpen: (target: ChartTarget) => void;
}

/**
 * «Grafico»: the calc on a time scale — each order a figure, its sizes in it
 * (their groups framed), the pauses (their reason's colour), the line's stops
 * (hatched: nights, weekends, «Ferma fino a…»), the blocks beside. A long
 * stretch with nothing made is drawn short («≈» on the scale; it says how
 * long it is). Down the page on a phone; across too, from a tablet up.
 */
export default function ScheduleChart({ result, completed, label, onBack, onOpen }: Props) {
  const { t, i18n } = useTranslation();
  const lang = i18n.resolvedLanguage ?? 'it';
  const units = { day: t('units.day'), hour: t('units.hour'), minute: t('units.minute') };
  const dur = (min: number) => formatDuration(min, units);
  const when = (d: Date) => {
    const p = formatDayParts(d, lang, true);
    return `${p.day} ${p.date} ${p.time}`;
  };

  const model = useMemo(
    () => chartModel(result, completed, new Date(resultNow(result))),
    [result, completed],
  );
  const [now] = useState(() => new Date());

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
    const spans = (model?.pieces ?? []).flatMap((p) =>
      p.sections.length > 0 ? p.sections.map((s) => [s.start, s.end]) : [[p.start, p.end]],
    );
    const shortest = Math.min(
      ...spans.map(([s, e]) => (e.getTime() - s.getTime()) / 60_000).filter((m) => m > 0),
    );
    const want = Number.isFinite(shortest) ? (28 * 60) / shortest : 48;
    const i = ZOOM.findIndex((z) => z >= want);
    return Math.min(Math.max(i < 0 ? ZOOM.length - 1 : i, 1), ZOOM.length - 2);
  });
  const pxPerHour = ZOOM[zoom];

  const axis = useMemo(() => {
    if (!model) return null;
    const marks = [
      ...model.pauses.flatMap((p) => [p.start, p.end]),
      ...model.stops.flatMap((s) => [s.start, s.end]),
    ];
    // (across: room for its words in a squeezed stop)
    const cap = Math.max(horizontal ? 104 : 64, pxPerHour);
    return chartAxis(model.start, model.end, model.busy, marks, pxPerHour, cap);
  }, [model, pxPerHour, horizontal]);
  const step = STEPS.find((m) => (m / 60) * pxPerHour >= (horizontal ? 56 : 40)) ?? 1440;
  const ticks = useMemo(() => (axis ? chartTicks(axis, step) : []), [axis, step]);

  // Zooming keeps the moment in the middle of the screen where it is.
  const scrollerRef = useRef<HTMLDivElement>(null);
  const chartRef = useRef<HTMLDivElement>(null);
  const anchorRef = useRef<number | null>(null);
  const middle = () => {
    const box = chartRef.current?.getBoundingClientRect();
    if (!box || !axis) return null;
    const at = horizontal
      ? window.innerWidth / 2 - box.left
      : window.innerHeight / 2 - box.top;
    return axis.time(at - PAD);
  };
  const changeZoom = (by: number) => {
    anchorRef.current = middle();
    setZoom((z) => Math.min(Math.max(z + by, 0), ZOOM.length - 1));
  };
  const showMoment = (ms: number, smooth: boolean) => {
    if (!axis) return;
    const p = PAD + axis.pos(ms);
    if (horizontal) {
      scrollerRef.current?.scrollTo({
        left: p - (scrollerRef.current.clientWidth ?? 0) / 2,
        behavior: smooth ? 'smooth' : 'auto',
      });
    } else {
      const top = (chartRef.current?.getBoundingClientRect().top ?? 0) + window.scrollY;
      window.scrollTo({ top: top + p - window.innerHeight / 2, behavior: smooth ? 'smooth' : 'auto' });
    }
  };
  // Opened (or turned): on now, when the calc runs through it; else its start.
  const nowIn =
    !!model && now.getTime() > model.start.getTime() + 60_000 && now < model.end;
  useLayoutEffect(() => {
    if (nowIn) showMoment(now.getTime(), false);
    else if (horizontal) scrollerRef.current?.scrollTo({ left: 0 });
    else window.scrollTo({ top: 0 });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [horizontal]);
  useLayoutEffect(() => {
    const at = anchorRef.current;
    anchorRef.current = null;
    if (at != null) showMoment(at, false);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [zoom]);

  // What a tap leads to, by the element's key.
  const targets = useMemo(() => {
    const map = new Map<string, ChartTarget>();
    for (const p of model?.pieces ?? []) {
      const order = { orderId: p.orderId, formIdx: p.formIdx };
      map.set(p.key, { kind: 'order', ...order });
      for (const s of p.sections) {
        map.set(`${p.key}:${s.sizeIdx}`, { kind: 'size', ...order, sizeIdx: s.sizeIdx });
      }
    }
    for (const q of model?.pauses ?? []) map.set(q.key, q.target);
    return map;
  }, [model]);
  const openAt = (el: Element) => {
    const key = el.closest<HTMLElement>('[data-chart]')?.dataset.chart;
    const target = key ? targets.get(key) : undefined;
    if (target) onOpen(target);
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
    <div className="no-print sticky top-0 z-30 border-b border-neutral-200 bg-white/95 backdrop-blur">
      <div className="mx-auto flex max-w-6xl items-center gap-2 px-3 py-2 sm:px-4">
        <button
          type="button"
          onClick={onBack}
          className="shrink-0 rounded-md border border-neutral-300 bg-white px-2.5 py-1.5 text-sm font-medium text-ink shadow-sm transition hover:border-brand-500 hover:text-brand-600"
        >
          ← {t('chart.back')}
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

  if (!model || !axis) {
    return (
      <div>
        {toolbar}
        <p className="px-4 py-10 text-center text-sm text-ink-soft">{t('chart.empty')}</p>
      </div>
    );
  }

  const P = (d: Date | number) => PAD + axis.pos(d);
  const length = axis.length + 2 * PAD;
  const hasBlocks = model.blocks.length > 0;
  const L = horizontal ? H : V;
  const blockAt = L.axis + L.gap;
  const mainAt = blockAt + (hasBlocks ? L.block + L.gap : 0);
  const crossEnd = horizontal ? mainAt + H.main : null;

  /** A thing from `p0` to `p1` on the time, from `c0` to `c1` across (null:
   *  to the end), `inset` in from both sides across. */
  const place = (p0: number, p1: number, c0: number, c1: number | null, inset = 0): CSSProperties =>
    horizontal
      ? {
          left: p0,
          width: Math.max(p1 - p0, 1),
          top: c0 + inset,
          height: (c1 ?? crossEnd ?? 0) - c0 - 2 * inset,
        }
      : {
          top: p0,
          height: Math.max(p1 - p0, 1),
          left: c0 + inset,
          ...(c1 == null ? { right: inset } : { width: c1 - c0 - 2 * inset }),
        };
  /** Room for a line of text along the time. */
  const fits = (len: number) => len >= (horizontal ? 44 : 15);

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

  const piece = (p: ChartPiece) => {
    const p0 = P(p.start);
    const p1 = P(p.end);
    const len = p1 - p0;
    const name = [p.orderNumber, p.product].filter(Boolean).join(' · ') || p.label;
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
        data-chart={p.key}
        role="button"
        tabIndex={0}
        title={pieceTitle(p)}
        className={`absolute cursor-pointer overflow-hidden rounded-md border-2 shadow-sm transition hover:shadow-md focus-visible:ring-2 focus-visible:ring-brand-300 focus-visible:outline-none ${
          p.done ? 'border-success/50 bg-success/10' : 'border-brand-500 bg-white hover:border-brand-700'
        }`}
        style={place(p0, p1, mainAt, crossEnd)}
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
                {fits(m1) && (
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
              data-chart={`${p.key}:${s.sizeIdx}`}
              role="button"
              tabIndex={0}
              title={`${sectionLabel(s)}\n${formatSpan(s.start, s.end)}`}
              className={`absolute flex hover:bg-brand-50/70 focus-visible:bg-brand-50 focus-visible:outline-none ${
                k > 0 ? (horizontal ? 'border-l border-dashed border-brand-300' : 'border-t border-dashed border-brand-300') : ''
              } ${horizontal ? 'items-end px-1 pb-0.5' : 'items-start justify-end px-1.5'}`}
              style={
                horizontal
                  ? { left: s0, width: s1 - s0, top: 0, bottom: 0 }
                  : { top: s0, height: s1 - s0, left: 0, right: 0 }
              }
            >
              {fits(s1 - s0) && (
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
              horizontal ? '' : 'max-w-[60%]'
            }`}
          >
            <span
              className={`shrink-0 rounded px-1 text-[10px] font-bold text-white ${
                p.done ? 'bg-success' : 'bg-brand-600'
              }`}
            >
              {p.done ? '✓' : ''}#{p.n}
              {p.part && ` ${t('chart.part', p.part)}`}
            </span>
            <span className="truncate font-semibold text-ink">{name}</span>
          </div>
        )}
        {p.sections.length === 0 && (horizontal ? len >= 44 : len >= 34) && (
          <div
            className={`pointer-events-none truncate px-1.5 text-[10px] leading-4 text-ink-soft sm:text-[11px] ${
              horizontal ? 'absolute right-0 bottom-0.5 left-0' : ''
            }`}
          >
            {[p.orderNumber || p.product ? p.label : '', dur(p.minutes)].filter(Boolean).join(' · ')}
          </div>
        )}
      </div>
    );
  };

  return (
    <div>
      {toolbar}
      <p className="no-print mx-auto max-w-6xl px-3 pt-2 text-xs text-ink-soft sm:px-4">
        {formatSpan(model.start, model.end)} · {t('chart.hint')}
      </p>
      <div
        ref={scrollerRef}
        className={horizontal ? 'overflow-x-auto overscroll-x-contain' : ''}
      >
        <div
          ref={chartRef}
          onClick={onClick}
          onKeyDown={onKeyDown}
          className={`relative select-none ${horizontal ? 'my-3' : 'mx-auto my-2 max-w-3xl px-2 sm:px-4'}`}
          style={
            horizontal
              ? { width: length, height: (crossEnd ?? 0) + 8 }
              : { height: length }
          }
        >
          {/* The scale: a line a tick, the day on the first of each; «≈»
              where it's squeezed. */}
          {ticks.map((k) => {
            const d = formatDayParts(new Date(k.at), lang, true);
            return (
              <Fragment key={k.at}>
                <div
                  aria-hidden
                  className={`pointer-events-none absolute ${k.day ? 'bg-neutral-300' : 'bg-neutral-200/70'}`}
                  style={
                    horizontal
                      ? { left: P(k.at), width: 1, top: L.axis - 6, bottom: 0 }
                      : { top: P(k.at), height: 1, left: L.axis - 6, right: 0 }
                  }
                />
                <div
                  className="pointer-events-none absolute text-[10px] leading-3 whitespace-nowrap text-ink-soft tabular-nums sm:text-[11px]"
                  style={
                    horizontal
                      ? { left: P(k.at), top: 2, transform: 'translateX(-50%)', textAlign: 'center' }
                      : { top: P(k.at), left: 0, width: L.axis - 8, transform: 'translateY(-50%)', textAlign: 'right' }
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
                    : { top: PAD + s.p0, height: s.p1 - s.p0, left: 0, width: L.axis - 8 }
                }
              >
                ≈
              </div>
            ))}

          {/* The blocks, beside the orders. */}
          {model.blocks.map((b) => (
            <div
              key={b.n}
              title={`${t('orders.block', { n: b.n })} · ${formatSpan(b.start, b.end)}`}
              className={`pointer-events-none absolute flex overflow-hidden rounded border border-neutral-300 bg-neutral-100 text-[10px] font-semibold whitespace-nowrap text-ink-soft ${
                horizontal ? 'items-center px-2' : 'flex-col items-center py-2'
              }`}
              style={place(P(b.start), P(b.end), blockAt, blockAt + L.block)}
            >
              <span style={horizontal ? undefined : { writingMode: 'vertical-rl', transform: 'rotate(180deg)' }}>
                {t('orders.block', { n: b.n })}
              </span>
            </div>
          ))}

          {model.pieces.map(piece)}

          {/* The pauses: between two orders, or in one (between its sizes). */}
          {model.pauses.map((q) => {
            const hex = pauseColorHex(q.reason?.color);
            const p0 = P(q.start);
            const p1 = P(q.end);
            const name = q.reason?.name ?? t(q.inOrder ? 'results.sizePause' : 'results.pause');
            const howLong = q.until ? t('chart.until', { when: when(q.end) }) : fmtPause(q.minutes);
            return (
              <div
                key={q.key}
                data-chart={q.key}
                role="button"
                tabIndex={0}
                title={`⏸ ${name} · ${howLong}\n${formatSpan(q.start, q.end)}`}
                className="absolute flex cursor-pointer items-center gap-1 overflow-hidden rounded border border-dashed px-1.5 text-[10px] leading-3 text-ink transition hover:brightness-95 focus-visible:ring-2 focus-visible:ring-brand-300 focus-visible:outline-none sm:text-[11px]"
                style={{
                  ...place(p0, p1, mainAt, crossEnd, q.inOrder ? (horizontal ? 18 : 14) : 0),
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
          {model.stops.map((s) => {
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
                className="pointer-events-none absolute flex items-center justify-center overflow-hidden border-y border-dashed text-center text-[10px] leading-3 text-ink-soft sm:text-[11px]"
                style={{
                  ...place(p0, p1, hasBlocks ? blockAt : mainAt, crossEnd),
                  ...(horizontal ? { borderTop: 'none', borderBottom: 'none', borderLeft: `1px dashed ${hex}88`, borderRight: `1px dashed ${hex}88` } : { borderColor: `${hex}88` }),
                  backgroundImage: `repeating-linear-gradient(135deg, ${hex}33 0 5px, ${hex}10 5px 10px)`,
                }}
              >
                {(horizontal ? p1 - p0 >= 44 : p1 - p0 >= 26) && (
                  <span className="rounded bg-white/85 px-1 py-px">
                    <span className="font-semibold text-ink">{what}</span> · {dur(minutes)}
                    <span className="block">
                      {t('chart.restarts', { when: when(s.end) })}
                    </span>
                  </span>
                )}
              </div>
            );
          })}

          {/* Now. */}
          {nowIn && (
            <div
              aria-hidden
              className="pointer-events-none absolute z-10 bg-brand-600"
              style={
                horizontal
                  ? { left: P(now), width: 2, top: 0, bottom: 0 }
                  : { top: P(now), height: 2, left: 0, right: 0 }
              }
            >
              <span
                className="absolute rounded bg-brand-600 px-1 text-[10px] leading-4 font-semibold whitespace-nowrap text-white"
                style={horizontal ? { top: 0, left: 2 } : { left: 0, top: -7 }}
              >
                {t('chart.now')}
              </span>
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
