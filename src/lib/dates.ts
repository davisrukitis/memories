const monthNames = [
  'january', 'february', 'march', 'april', 'may', 'june',
  'july', 'august', 'september', 'october', 'november', 'december'
];

/** Accepts full names and the usual short forms (Jan, Sept). */
function monthNumber(name: string) {
  if (name.length < 3) return 0;
  return monthNames.findIndex((month) => month.startsWith(name.toLowerCase())) + 1;
}

function validDateParts(year: number, month: number, day: number) {
  const date = new Date(Date.UTC(year, month - 1, day));
  return date.getUTCFullYear() === year
    && date.getUTCMonth() === month - 1
    && date.getUTCDate() === day;
}

/**
 * Keeps the precision supplied by the source instead of inventing missing parts.
 *
 * Supported JSON values:
 * - 2025            -> 2025
 * - 2025-12         -> 2025-12
 * - December 2025   -> 2025-12
 * - 2025-12-03      -> 2025-12-03
 * - 3 December 2025 -> 2025-12-03
 *
 * EXIF Date objects remain exact YYYY-MM-DD dates.
 */
export function dateToIso(value: unknown, strict = false): string | undefined {
  if (value === undefined || value === null || value === '') return undefined;

  if (value instanceof Date && !Number.isNaN(value.valueOf())) {
    return value.toISOString().slice(0, 10);
  }

  const raw = String(value).trim();
  if (!raw || /^(?:unknown|unsure|n\/?a|none)$/i.test(raw)) return undefined;

  const fullNumeric = raw.match(/^(\d{4})[-/:](\d{1,2})[-/:](\d{1,2})(?:\D|$)/);
  if (fullNumeric) {
    const year = Number(fullNumeric[1]);
    const month = Number(fullNumeric[2]);
    const day = Number(fullNumeric[3]);
    if (!validDateParts(year, month, day)) return undefined;
    return `${String(year).padStart(4, '0')}-${String(month).padStart(2, '0')}-${String(day).padStart(2, '0')}`;
  }

  const yearMonth = raw.match(/^(\d{4})[-/:](\d{1,2})$/);
  if (yearMonth) {
    const year = Number(yearMonth[1]);
    const month = Number(yearMonth[2]);
    if (month < 1 || month > 12) return undefined;
    return `${String(year).padStart(4, '0')}-${String(month).padStart(2, '0')}`;
  }

  const yearOnly = raw.match(/^(\d{4})$/);
  if (yearOnly) return yearOnly[1];

  const monthYear = raw.match(/^([a-z]+)\s+(\d{4})$/i);
  if (monthYear) {
    const month = monthNumber(monthYear[1]);
    if (month) return `${monthYear[2]}-${String(month).padStart(2, '0')}`;
  }

  const yearMonthName = raw.match(/^(\d{4})\s+([a-z]+)$/i);
  if (yearMonthName) {
    const month = monthNumber(yearMonthName[2]);
    if (month) return `${yearMonthName[1]}-${String(month).padStart(2, '0')}`;
  }

  const dayMonthYear = raw.match(/^(\d{1,2})(?:st|nd|rd|th)?\s+([a-z]+)\s+(\d{4})$/i);
  if (dayMonthYear) {
    const day = Number(dayMonthYear[1]);
    const month = monthNumber(dayMonthYear[2]);
    const year = Number(dayMonthYear[3]);
    if (!month || !validDateParts(year, month, day)) return undefined;
    return `${String(year).padStart(4, '0')}-${String(month).padStart(2, '0')}-${String(day).padStart(2, '0')}`;
  }

  const monthDayYear = raw.match(/^([a-z]+)\s+(\d{1,2})(?:st|nd|rd|th)?(?:,)?\s+(\d{4})$/i);
  if (monthDayYear) {
    const month = monthNumber(monthDayYear[1]);
    const day = Number(monthDayYear[2]);
    const year = Number(monthDayYear[3]);
    if (!month || !validDateParts(year, month, day)) return undefined;
    return `${String(year).padStart(4, '0')}-${String(month).padStart(2, '0')}-${String(day).padStart(2, '0')}`;
  }

  if (strict) return undefined;

  // A note such as "circa 2025" still safely resolves to the known year only.
  const containedYear = raw.match(/\b(\d{4})\b/);
  return containedYear?.[1];
}

/** For dates typed by hand: a misspelled month is an error, not just a year. */
export const typedDate = (value: unknown) => dateToIso(value, true);

export function formatDate(value?: string) {
  if (!value) return 'Unknown';

  const exactDate = value.match(/^(\d{4})-(\d{2})-(\d{2})$/);
  if (exactDate) {
    const [, year, month, day] = exactDate;
    const parsed = new Date(Date.UTC(Number(year), Number(month) - 1, Number(day)));
    if (!Number.isNaN(parsed.valueOf())) {
      return new Intl.DateTimeFormat('en-GB', {
        day: 'numeric',
        month: 'long',
        year: 'numeric',
        timeZone: 'UTC'
      }).format(parsed);
    }
  }

  const monthOnly = value.match(/^(\d{4})-(\d{2})$/);
  if (monthOnly) {
    const [, year, month] = monthOnly;
    const parsed = new Date(Date.UTC(Number(year), Number(month) - 1, 1));
    if (!Number.isNaN(parsed.valueOf())) {
      return new Intl.DateTimeFormat('en-GB', {
        month: 'long',
        year: 'numeric',
        timeZone: 'UTC'
      }).format(parsed);
    }
  }

  if (/^\d{4}$/.test(value)) return value;
  return 'Unknown';
}
