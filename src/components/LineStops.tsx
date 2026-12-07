import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { formatDayParts, formatDuration } from '../utils/format';
import type { Span } from '../utils/lineStops';

/** How many stops show before «▸ Altri». */
const SHOWN = 2;

/**
 * Under «Durata Totale»: when the line stops and when it starts again (nights,
 * weekends — the pauses between orders are part of the work, not here).
 */
export default function LineStops({ stops }: { stops: Span[] }) {
  const { t, i18n } = useTranslation();
  const lang = i18n.resolvedLanguage ?? 'it';
  const [all, setAll] = useState(false);
  const when = (d: Date) => {
    const p = formatDayParts(d, lang, true);
    return `${p.day} ${p.date} ${p.time}`;
  };
  const units = {
    day: t('units.day'),
    hour: t('units.hour'),
    minute: t('units.minute'),
  };
  const shown = all ? stops : stops.slice(0, SHOWN);
  return (
    <div className="text-xs tabular-nums">
      <ul className="space-y-1">
        {shown.map(s => (
          <li
            key={s.start.getTime()}
            title={formatDuration((s.end.getTime() - s.start.getTime()) / 60_000, units)}
            className="grid grid-cols-[auto_1fr] gap-x-2 border-t border-neutral-200 pt-1 first:border-t-0 first:pt-0"
          >
            <span className="text-ink-soft">⏸ {t('results.lineStops.stops')}</span>
            <span className="font-medium text-ink">{when(s.start)}</span>
            <span className="text-ink-soft">▶ {t('results.lineStops.resumes')}</span>
            <span className="font-medium text-ink">{when(s.end)}</span>
          </li>
        ))}
      </ul>
      {stops.length > SHOWN && (
        <button
          type="button"
          onClick={() => setAll(v => !v)}
          aria-expanded={all}
          className="no-print mt-1 font-medium text-brand-700 hover:underline"
        >
          {all
            ? t('results.lineStops.less')
            : t('results.lineStops.more', { count: stops.length - SHOWN })}
        </button>
      )}
    </div>
  );
}
