import { createContext, useContext } from 'react';
import type { ScheduleResult } from '../types';

/** The computed result of the calc on screen while it's tracked (opened from
 *  Salvati / Produzione) — lets the form show when each size and order ends.
 *  Null for a fresh calc. */
export const TrackedResultContext = createContext<ScheduleResult | null>(null);

export const useTrackedResult = (): ScheduleResult | null =>
  useContext(TrackedResultContext);

/** The result on screen, after «Calcola» or opened (tracked or not) — the form
 *  tells which of its sizes the schedule splits. */
export const ScheduleResultContext = createContext<ScheduleResult | null>(null);

export const useScheduleResult = (): ScheduleResult | null =>
  useContext(ScheduleResultContext);
