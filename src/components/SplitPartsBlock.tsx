import { Fragment } from 'react';
import { useTranslation } from 'react-i18next';
import type { CalculatorMode } from '../types';
import { formatDayParts, formatDuration, formatLength } from '../utils/format';
import type { PartSize, SplitPart } from '../utils/splitParts';

/**
 * An order — or one of its sizes — the schedule splits (a weekend, a night
 * off, a stop…): each part when it starts — or restarts — and stops, what it
 * makes (each size's share when it has several), and from the second part on
 * what's still to make and when it's all done.
 */
export default function SplitPartsBlock({
  parts,
  mode,
}: {
  parts: SplitPart[];
  mode: CalculatorMode;
}) {
  const { t, i18n } = useTranslation();
  const lang = i18n.resolvedLanguage ?? 'it';
  const units = {
    day: t('units.day'),
    hour: t('units.hour'),
    minute: t('units.minute'),
  };
  const unitWord = t(
    mode === 'profiles' ? 'results.col.profiles' : 'results.col.sheets'
  ).toLowerCase();
  const qty = (m: number, n?: number) =>
    `${formatLength(m)} m${n !== undefined ? ` · ${n} ${unitWord}` : ''}`;
  const when = (d: Date) => t('results.split.when', formatDayParts(d, lang));
  const sizesLine = (s?: PartSize[]) =>
    s && s.length > 0
      ? s.map(x => `${x.pieces} × ${x.length}`).join(', ')
      : null;

  return (
    <div className="mt-2 rounded-md border border-amber-200 bg-amber-50/50 p-2 text-xs">
      <div className="mb-1 font-semibold text-amber-700">
        {t('results.splitParts', { n: parts.length })}
      </div>
      <ol className="space-y-1">
        {parts.map((p, k) => {
          const first = k === 0;
          const last = k === parts.length - 1;
          // [label, value, its look, the sizes under it]
          const lines: [string, string, string, string | null][] = [];
          lines.push(
            first
              ? [t('results.split.start'), when(p.start), 'text-ink', null]
              : [t('results.split.resumes'), when(p.start), 'font-semibold text-success', null]
          );
          if (!first) {
            lines.push([
              t('results.split.left'),
              qty(p.leftM, p.leftPieces),
              'font-semibold text-ink',
              last ? sizesLine(p.sizes) : null,
            ]);
          }
          if (!last) {
            lines.push([
              t('results.split.made'),
              qty(p.metersM, p.pieces),
              'font-semibold text-ink',
              sizesLine(p.sizes),
            ]);
            lines.push([t('results.split.stops'), when(p.end), 'font-semibold text-amber-700', null]);
          } else {
            lines.push([t('results.split.end'), when(p.end), 'text-ink', null]);
          }
          const next = parts[k + 1];
          return (
            <Fragment key={k}>
              <li className="rounded border border-amber-100 bg-white/70 p-1.5 tabular-nums">
                <div className="mb-0.5 flex items-center justify-between gap-2">
                  <span className="font-semibold text-amber-700">
                    {t('results.part', { n: k + 1 })}
                  </span>
                  <span className="text-ink-soft">
                    {formatDuration(p.minutes, units)}
                  </span>
                </div>
                <dl className="grid grid-cols-[auto_1fr] gap-x-3 gap-y-0.5">
                  {lines.map(([label, value, cls, sizes]) => (
                    <Fragment key={label}>
                      <dt className="text-ink-soft">{label}</dt>
                      <dd className={cls}>
                        {value}
                        {sizes && (
                          <span className="block font-normal text-ink-soft">
                            {sizes}
                          </span>
                        )}
                      </dd>
                    </Fragment>
                  ))}
                </dl>
              </li>
              {next && (
                // How long the order waits between its parts.
                <li className="text-center text-[11px] text-ink-soft">
                  ⏸{' '}
                  {t('results.split.idle', {
                    time: formatDuration(
                      (next.start.getTime() - p.end.getTime()) / 60_000,
                      units
                    ),
                  })}
                </li>
              )}
            </Fragment>
          );
        })}
      </ol>
    </div>
  );
}

/** A multi-size order stopping between two of its sizes: for how long, when
 *  it stops and starts again. */
export function StopBetweenSizes({ start, end }: { start: Date; end: Date }) {
  const { t, i18n } = useTranslation();
  const lang = i18n.resolvedLanguage ?? 'it';
  const when = (d: Date) => {
    const p = formatDayParts(d, lang, true);
    return `${p.day} ${p.date} ${p.time}`;
  };
  const time = formatDuration((end.getTime() - start.getTime()) / 60_000, {
    day: t('units.day'),
    hour: t('units.hour'),
    minute: t('units.minute'),
  });
  return (
    <div className="flex flex-wrap items-center justify-between gap-x-3 gap-y-0.5 rounded-md border border-dashed border-amber-300 bg-amber-50/60 px-2 py-1 text-xs tabular-nums">
      <span className="font-semibold text-amber-700">
        ⏸ {t('results.split.idle', { time })}
      </span>
      <span className="text-ink-soft">
        {when(start)} → {when(end)}
      </span>
    </div>
  );
}
