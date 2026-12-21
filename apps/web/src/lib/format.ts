import { useMemo } from 'react';
import { useTranslation } from 'react-i18next';
import type { Lang, Localized } from '../api/types.ts';

export function currentLang(resolved: string | undefined): Lang {
  return resolved === 'es' ? 'es' : 'en';
}

/** Picks the active language from a `{ en, es }` value, falling back to the other one. */
export function pickLocalized(value: Localized | null | undefined, lang: Lang): string {
  if (!value) return '';
  if (typeof value === 'string') return value;
  return value[lang] || value[lang === 'en' ? 'es' : 'en'] || '';
}

function intlLocale(lang: Lang): string {
  return lang === 'es' ? 'es-ES' : 'en-GB';
}

function parseDate(v: string | null | undefined): Date | null {
  if (!v) return null;
  const d = new Date(v);
  return Number.isNaN(d.getTime()) ? null : d;
}

export interface Formatters {
  lang: Lang;
  money: (n: number) => string;
  moneyCompact: (n: number) => string;
  number: (n: number) => string;
  date: (v: string | null | undefined) => string;
  dateTime: (v: string | null | undefined) => string;
  country: (code: string | null | undefined) => string;
  age: (dob: string | null | undefined) => number | null;
  text: (v: Localized | null | undefined) => string;
}

export function useFormat(): Formatters {
  const { i18n } = useTranslation();
  const lang = currentLang(i18n.resolvedLanguage);
  return useMemo(() => {
    const loc = intlLocale(lang);
    const money = new Intl.NumberFormat(loc, { style: 'currency', currency: 'EUR', maximumFractionDigits: 0 });
    const moneyCompact = new Intl.NumberFormat(loc, {
      style: 'currency',
      currency: 'EUR',
      notation: 'compact',
      maximumFractionDigits: 1,
    });
    const number = new Intl.NumberFormat(loc);
    const date = new Intl.DateTimeFormat(loc, { dateStyle: 'medium' });
    const dateTime = new Intl.DateTimeFormat(loc, { dateStyle: 'medium', timeStyle: 'short' });
    let regions: Intl.DisplayNames | null = null;
    try {
      regions = new Intl.DisplayNames([loc], { type: 'region' });
    } catch {
      regions = null;
    }
    return {
      lang,
      money: (n) => money.format(n),
      moneyCompact: (n) => moneyCompact.format(n),
      number: (n) => number.format(n),
      date: (v) => {
        const d = parseDate(v);
        return d ? date.format(d) : '';
      },
      dateTime: (v) => {
        const d = parseDate(v);
        return d ? dateTime.format(d) : '';
      },
      country: (code) => {
        if (!code) return '';
        try {
          return regions?.of(code.toUpperCase()) ?? code;
        } catch {
          return code;
        }
      },
      age: (dob) => {
        const d = parseDate(dob);
        if (!d) return null;
        const now = new Date();
        let a = now.getFullYear() - d.getFullYear();
        const m = now.getMonth() - d.getMonth();
        if (m < 0 || (m === 0 && now.getDate() < d.getDate())) a -= 1;
        return a;
      },
      text: (v) => pickLocalized(v, lang),
    };
  }, [lang]);
}
