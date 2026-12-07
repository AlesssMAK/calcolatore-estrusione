import { format } from 'date-fns';
import { it, enUS, es } from 'date-fns/locale';
import type { Locale } from 'date-fns';
import { splitDuration } from './calculator';
import type { SupportedLanguage } from '../i18n';

const LOCALES: Record<SupportedLanguage, Locale> = {
  it,
  en: enUS,
  es,
};

export function getDateFnsLocale(lang: string): Locale {
  const key = (['it', 'en', 'es'] as const).find((l) => l === lang) ?? 'it';
  return LOCALES[key];
}

export function formatDateTime(date: Date, lang: string): string {
  return format(date, 'd MMMM yyyy, HH:mm', { locale: getDateFnsLocale(lang) });
}

/** formatDateTime in two parts, for places that drop the time to its own line
 *  when the full date-time doesn't fit. */
export function formatDateParts(
  date: Date,
  lang: string,
): { date: string; time: string } {
  const locale = getDateFnsLocale(lang);
  return {
    date: format(date, 'd MMMM yyyy', { locale }),
    time: format(date, 'HH:mm', { locale }),
  };
}

/** Meters as the results show them: whole from 100 m, else up to 2 decimals. */
export function formatLength(m: number): string {
  return m >= 100 ? m.toFixed(0) : m.toFixed(2).replace(/\.?0+$/, '');
}

/** A moment by its weekday — "sabato", "12.12", "11:00" (short: "sab"). */
export function formatDayParts(
  date: Date,
  lang: string,
  short = false,
): { day: string; date: string; time: string } {
  const locale = getDateFnsLocale(lang);
  return {
    day: format(date, short ? 'EEE' : 'EEEE', { locale }),
    date: format(date, 'dd.MM', { locale }),
    time: format(date, 'HH:mm', { locale }),
  };
}

export function formatShortDateTime(date: Date, lang: string): string {
  return format(date, 'dd.MM.yyyy HH:mm', { locale: getDateFnsLocale(lang) });
}

/** A span in short: "08.11.2026 14:30 → 16:30", the end's date only when it
 *  falls on another day ("08.11.2026 22:00 → 09.11.2026 06:00"). */
export function formatSpan(start: Date, end: Date): string {
  const sameDay = start.toDateString() === end.toDateString();
  return `${format(start, 'dd.MM.yyyy HH:mm')} → ${format(end, sameDay ? 'HH:mm' : 'dd.MM.yyyy HH:mm')}`;
}

interface UnitLabels {
  day: string;
  hour: string;
  minute: string;
}

export function formatDuration(
  totalMinutes: number,
  units: UnitLabels,
  options: { alwaysShowMinutes?: boolean } = {},
): string {
  const { days, hours, minutes } = splitDuration(totalMinutes);
  const parts: string[] = [];
  if (days > 0) parts.push(`${days}${units.day}`);
  if (hours > 0) parts.push(`${hours}${units.hour}`);
  if (minutes > 0 || options.alwaysShowMinutes || parts.length === 0) {
    parts.push(`${minutes}${units.minute}`);
  }
  return parts.join(' ');
}
