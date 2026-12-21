// Small, locale-independent string/date helpers (no Intl, no localeCompare,
// so output is identical on every machine).

export function stripAccents(s: string): string {
  return s.normalize('NFD').replace(/[\u0300-\u036f]/g, '');
}

/** Lowercase, accent-free, single-spaced, hyphens/apostrophes ignored. */
export function norm(s: string): string {
  return stripAccents(s).toLowerCase().replace(/['’-]/g, ' ').replace(/\s+/g, ' ').trim();
}

export function slugify(s: string): string {
  return stripAccents(s)
    .toLowerCase()
    .replace(/&/g, ' ')
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '');
}

/** Plain ASCII handle part, e.g. "Lucía" -> "lucia". */
export function handle(s: string): string {
  return stripAccents(s).toLowerCase().replace(/[^a-z0-9]/g, '');
}

function groupThousands(n: number, sep: string): string {
  return String(n).replace(/\B(?=(\d{3})+(?!\d))/g, sep);
}

/** "€48,500,000" */
export function eurFullEn(n: number): string {
  return '€' + groupThousands(n, ',');
}
/** "48.500.000 €" */
export function eurFullEs(n: number): string {
  return groupThousands(n, '.') + ' €';
}
/** "€48.5m" / "€750k" */
export function eurShortEn(n: number): string {
  if (n >= 1_000_000) return '€' + trimDecimal(n / 1_000_000) + 'm';
  return '€' + Math.round(n / 1000) + 'k';
}
/** "48,5 M€" / "750.000 €" */
export function eurShortEs(n: number): string {
  if (n >= 1_000_000) return trimDecimal(n / 1_000_000).replace('.', ',') + ' M€';
  return eurFullEs(n);
}
function trimDecimal(x: number): string {
  const r = Math.round(x * 10) / 10;
  return Number.isInteger(r) ? String(r) : r.toFixed(1);
}

const DAY_MS = 86_400_000;

export function isoDate(ms: number): string {
  return new Date(ms).toISOString().slice(0, 10);
}
/** ISO 8601 UTC without milliseconds, e.g. 2026-08-15T14:00:00Z */
export function isoDateTime(ms: number): string {
  return new Date(ms).toISOString().replace(/\.\d{3}Z$/, 'Z');
}
export function utc(y: number, m1: number, d: number, h = 0, min = 0): number {
  return Date.UTC(y, m1 - 1, d, h, min);
}
export function addDays(ms: number, days: number): number {
  return ms + days * DAY_MS;
}

/** Full years between a YYYY-MM-DD birth date and a reference timestamp (UTC). */
export function ageOn(dob: string, refMs: number): number {
  const [y, m, d] = dob.split('-').map(Number) as [number, number, number];
  const ref = new Date(refMs);
  let age = ref.getUTCFullYear() - y;
  const beforeBirthday = ref.getUTCMonth() + 1 < m || (ref.getUTCMonth() + 1 === m && ref.getUTCDate() < d);
  if (beforeBirthday) age--;
  return age;
}

export function cap(s: string): string {
  return s.charAt(0).toUpperCase() + s.slice(1);
}
