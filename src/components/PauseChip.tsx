import { format } from 'date-fns';
import { useTranslation } from 'react-i18next';
import { fmtPause, pauseColorHex } from '../lib/pauseReasons';
import type { PauseFields } from '../utils/blocks';

/** A pause as a slim row of the «Organizza» lists — between two blocks, or
 *  after a size: its reason (colour, name; else `label`) and how long — or
 *  until when. */
export default function PauseChip({
  pause,
  label,
}: {
  pause: PauseFields;
  label?: string;
}) {
  const { t } = useTranslation();
  const hex = pauseColorHex(pause.gapReason?.color ?? 'grey');
  return (
    <li
      className="flex items-center gap-2 rounded-md border px-2 py-1 text-xs text-ink"
      style={{ backgroundColor: `${hex}14`, borderColor: `${hex}66` }}
    >
      <span
        aria-hidden
        className="h-2 w-2 shrink-0 rounded-full"
        style={{ backgroundColor: hex }}
      />
      <span className="min-w-0 flex-1 truncate font-medium">
        ⏸ {pause.gapReason?.name ?? label ?? t('orders.togglePause')}
      </span>
      {pause.gapUntil !== undefined
        ? pause.gapUntil && (
            <span className="shrink-0 text-ink-soft">
              → {format(new Date(pause.gapUntil), 'dd.MM HH:mm')}
            </span>
          )
        : (pause.gapAfterMin ?? 0) > 0 && (
            <span className="shrink-0 text-ink-soft">
              {fmtPause(pause.gapAfterMin ?? 0)}
            </span>
          )}
    </li>
  );
}
