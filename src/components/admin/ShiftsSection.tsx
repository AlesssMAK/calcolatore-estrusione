import { fmtHour, MAX_SHIFTS, SHIFT_PRESETS, type Shift } from '../../lib/shifts';
import { genId } from '../../utils/defaults';
import { TrashIcon } from '../ActionIcons';
import { toolBtnCls, toolIconCls } from '../toolButton';
import { adminLabelCls } from './adminStyles';

// 30-min slots (hours): an end not after the start runs over midnight.
const SLOTS: number[] = [];
for (let h = 0; h < 24; h += 0.5) SLOTS.push(h);

const selectCls =
  'h-9 rounded-md border border-neutral-300 bg-white px-2 text-sm text-ink shadow-sm transition focus:border-brand-600 focus:ring-2 focus:ring-brand-200 focus:outline-none';
const nameCls =
  'h-9 min-w-0 flex-1 basis-full rounded-md border border-neutral-300 bg-white px-3 text-sm text-ink shadow-sm transition focus:border-brand-600 focus:ring-2 focus:ring-brand-200 focus:outline-none sm:basis-0';
const chipCls =
  'rounded-md border border-neutral-300 bg-white px-2.5 py-1 text-xs font-medium text-ink-soft shadow-sm transition hover:border-brand-400 hover:text-ink disabled:opacity-40';

/** "Turni" of the global settings: the shifts the line is worked in — the
 *  «Grafico» shows a shift, two, a day (from the first's start) or a week.
 *  Edits only the settings draft — they reach company_settings.shifts with the
 *  modal's «Salva». */
export default function ShiftsSection({
  shifts,
  onChange,
}: {
  shifts: Shift[];
  onChange: (shifts: Shift[]) => void;
}) {
  const set = (i: number, patch: Partial<Shift>) =>
    onChange(shifts.map((s, j) => (j === i ? { ...s, ...patch } : s)));
  const add = () => {
    const start = shifts.length > 0 ? shifts[shifts.length - 1].end % 24 : 6;
    onChange([
      ...shifts,
      { id: genId(), name: `Turno ${shifts.length + 1}`, start, end: (start + 8) % 24 },
    ]);
  };
  const applyPreset = (key: string) => {
    const preset = SHIFT_PRESETS.find((p) => p.key === key);
    if (!preset) return;
    if (shifts.length > 0 && !window.confirm(`Sostituire i turni con «${preset.label}»?`)) return;
    onChange(preset.shifts.map((s) => ({ ...s, id: genId() })));
  };

  return (
    <section>
      <div className="flex items-center justify-between gap-3">
        <h4 className={adminLabelCls}>Turni ({shifts.length})</h4>
        <button
          type="button"
          onClick={add}
          disabled={shifts.length >= MAX_SHIFTS}
          className="inline-flex items-center gap-1 rounded-md border border-brand-600 bg-brand-600 px-2.5 py-1 text-xs font-semibold text-white shadow-sm transition hover:bg-brand-700 disabled:opacity-40"
        >
          <span aria-hidden className="text-sm leading-none">+</span>
          Nuovo Turno
        </button>
      </div>

      {shifts.length === 0 ? (
        <p className="mt-2 rounded-md border border-dashed border-neutral-300 p-4 text-center text-sm text-ink-soft">
          Nessun turno.
        </p>
      ) : (
        <ul className="mt-2 space-y-2">
          {shifts.map((s, i) => (
            <li key={s.id} className="rounded-lg border border-neutral-200 bg-white p-2.5 shadow-sm">
              <div className="flex flex-wrap items-center gap-2">
                <input
                  type="text"
                  maxLength={24}
                  aria-label="Nome del turno"
                  placeholder={`Turno ${i + 1}`}
                  value={s.name}
                  onChange={(e) => set(i, { name: e.target.value })}
                  className={nameCls}
                />
                <select
                  aria-label="Inizio"
                  value={s.start}
                  onChange={(e) => set(i, { start: Number(e.target.value) })}
                  className={selectCls}
                >
                  {SLOTS.map((h) => (
                    <option key={h} value={h}>
                      {fmtHour(h)}
                    </option>
                  ))}
                </select>
                <span className="text-ink-soft">–</span>
                <select
                  aria-label="Fine"
                  value={s.end % 24}
                  onChange={(e) => set(i, { end: Number(e.target.value) })}
                  className={selectCls}
                >
                  {SLOTS.map((h) => (
                    <option key={h} value={h}>
                      {fmtHour(h)}
                    </option>
                  ))}
                </select>
                <button
                  type="button"
                  onClick={() => onChange(shifts.filter((_, j) => j !== i))}
                  aria-label="Elimina"
                  title="Elimina"
                  className={`${toolBtnCls()} ml-auto hover:border-danger hover:text-danger`}
                >
                  <TrashIcon className={toolIconCls} />
                </button>
              </div>
              {s.start % 24 === s.end % 24 && (
                <p className="mt-1 text-xs text-danger">Inizio e fine uguali: il turno non viene salvato.</p>
              )}
              {i === 0 && shifts.length > 1 && (
                <p className="mt-1 text-xs text-ink-soft">Il primo turno apre la giornata.</p>
              )}
            </li>
          ))}
        </ul>
      )}

      <div className="mt-2 flex flex-wrap items-center gap-1.5">
        <span className="text-xs text-ink-soft">Base:</span>
        {SHIFT_PRESETS.map((p) => (
          <button key={p.key} type="button" onClick={() => applyPreset(p.key)} className={chipCls}>
            {p.label}
          </button>
        ))}
      </div>
      <p className="mt-2 text-xs text-ink-soft">
        Nel «Grafico» si vede un turno, due turni, un giorno (dall’inizio del
        primo turno) o una settimana; i confini dei turni sono segnati sulla
        scala. Un turno con la fine prima dell’inizio passa la mezzanotte.
      </p>
    </section>
  );
}
