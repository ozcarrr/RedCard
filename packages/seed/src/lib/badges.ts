// Original, generic SVG badges: a simple shield or roundel in two colours with
// the club's initials. They are NOT based on any real crest.

import type { Rng } from './prng.ts';
import { stripAccents } from './text-utils.ts';

export const PRIMARY_PALETTE = [
  '#1F3A93', '#B22222', '#2E7D32', '#6A1B9A', '#00838F', '#37474F', '#283593', '#EF6C00',
  '#4E342E', '#00695C', '#AD1457', '#1565C0', '#558B2F', '#212121', '#8E2430', '#5D4037',
  '#0D47A1', '#C62828', '#F9A825', '#455A64',
] as const;
export const SECONDARY_PALETTE = ['#FFFFFF', '#F5F0E1', '#FFD54F', '#90CAF9', '#212121', '#B0BEC5', '#FFAB91'] as const;

function luminance(hex: string): number {
  const n = parseInt(hex.slice(1), 16);
  const ch = [(n >> 16) & 255, (n >> 8) & 255, n & 255].map((v) => {
    const c = v / 255;
    return c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
  });
  return 0.2126 * ch[0]! + 0.7152 * ch[1]! + 0.0722 * ch[2]!;
}
function contrast(a: string, b: string): number {
  const [hi, lo] = [luminance(a), luminance(b)].sort((x, y) => y - x) as [number, number];
  return (hi + 0.05) / (lo + 0.05);
}
/** Black or white, whichever reads better on the given fill. */
export function inkFor(fill: string): string {
  return contrast(fill, '#FFFFFF') >= contrast(fill, '#111111') ? '#FFFFFF' : '#111111';
}

/** Picks a primary/secondary pair with decent contrast that is not in `taken`. */
export function pickColors(rng: Rng, taken: Set<string>): { primary: string; secondary: string } {
  for (let i = 0; i < 500; i++) {
    const primary = rng.pick(PRIMARY_PALETTE);
    const secondary = rng.pick(SECONDARY_PALETTE);
    const key = primary + secondary;
    if (contrast(primary, secondary) < 2.5 || taken.has(key)) continue;
    taken.add(key);
    return { primary, secondary };
  }
  throw new Error('could not pick distinct colours');
}

const STOP = new Set(['de', 'del', 'la', '&', 'and', 'the']);

/** Default initials: words -> initials (max 3), one word -> first 3 letters. */
export function initialsFor(shortName: string): string {
  const words = stripAccents(shortName).toUpperCase().split(/\s+/).filter((w) => !STOP.has(w.toLowerCase()));
  if (words.length === 1) return words[0]!.replace(/[^A-Z]/g, '').slice(0, 3);
  return words.slice(0, 3).map((w) => w[0]).join('');
}
/** Longer fallback used when two clubs in a league share default initials. */
export function initialsLong(shortName: string): string {
  const words = stripAccents(shortName).toUpperCase().split(/\s+/).filter((w) => !STOP.has(w.toLowerCase()));
  if (words.length === 1) return words[0]!.replace(/[^A-Z]/g, '').slice(0, 3);
  return (words[0]![0]! + words[1]!.replace(/[^A-Z]/g, '').slice(0, 2)).slice(0, 3);
}

const SHIELD = 'M60 6 L112 18 V66 C112 100 90 122 60 136 C30 122 8 100 8 66 V18 Z';

export function badgeSvg(opts: {
  slug: string;
  shortName: string;
  initials: string;
  primary: string;
  secondary: string;
  variant: number;
}): string {
  const { slug, initials, primary: p, secondary: s } = opts;
  const id = `rc-${slug}`;
  const title = `${opts.shortName} — generic RedCard! badge`;
  const big = initials.length >= 3 ? 30 : 38;
  const small = initials.length >= 3 ? 21 : 28; // fits inside the round plate
  const text = (fill: string, y: number, size = big) =>
    `<text x="60" y="${y}" text-anchor="middle" dominant-baseline="central" font-family="Arial, Helvetica, sans-serif" font-size="${size}" font-weight="700" letter-spacing="1" fill="${fill}">${initials}</text>`;
  const plate = (cy: number) =>
    `<circle cx="60" cy="${cy}" r="31" fill="${p}" stroke="${s}" stroke-width="4"/>` + text(inkFor(p), cy + 1, small);
  let body: string;
  switch (opts.variant % 5) {
    case 0: // shield, horizontal band
      body =
        `<path d="${SHIELD}" fill="${p}" stroke="${s}" stroke-width="5"/>` +
        `<rect x="8" y="50" width="104" height="36" fill="${s}" clip-path="url(#${id})"/>` +
        text(inkFor(s), 69) +
        `<path d="M60 20 l4 9 h9 l-7 6 l3 9 l-9 -6 l-9 6 l3 -9 l-7 -6 h9 Z" fill="${s}"/>`;
      break;
    case 1: // shield, vertical stripes
      body =
        `<path d="${SHIELD}" fill="${p}"/>` +
        `<g clip-path="url(#${id})" fill="${s}"><rect x="23" y="0" width="15" height="140"/><rect x="53" y="0" width="15" height="140"/><rect x="83" y="0" width="15" height="140"/></g>` +
        `<path d="${SHIELD}" fill="none" stroke="${p}" stroke-width="5"/>` +
        plate(72);
      break;
    case 2: // shield, chevron
      body =
        `<path d="${SHIELD}" fill="${p}" stroke="${s}" stroke-width="5"/>` +
        `<path d="M8 30 L60 62 L112 30 V50 L60 82 L8 50 Z" fill="${s}" clip-path="url(#${id})"/>` +
        text(inkFor(p), 104);
      break;
    case 3: // shield, diagonal sash
      body =
        `<path d="${SHIELD}" fill="${p}" stroke="${s}" stroke-width="5"/>` +
        `<path d="M0 30 L30 0 L130 100 L100 130 Z" fill="${s}" clip-path="url(#${id})"/>` +
        plate(72);
      break;
    default: // roundel
      body =
        `<circle cx="60" cy="71" r="54" fill="${s}" stroke="${p}" stroke-width="6"/>` +
        `<circle cx="60" cy="71" r="40" fill="${p}"/>` +
        `<circle cx="60" cy="71" r="46" fill="none" stroke="${p}" stroke-width="2" stroke-dasharray="3 4"/>` +
        text(inkFor(p), 72);
  }
  return (
    `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 120 142" width="120" height="142" role="img" aria-labelledby="${id}-t">\n` +
    `<title id="${id}-t">${escapeXml(title)}</title>\n` +
    `<defs><clipPath id="${id}"><path d="${SHIELD}"/></clipPath></defs>\n` +
    body.replace(/></g, '>\n<') +
    '\n</svg>\n'
  );
}

function escapeXml(s: string): string {
  return s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
}
