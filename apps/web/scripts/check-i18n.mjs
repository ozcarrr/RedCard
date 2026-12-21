#!/usr/bin/env node
// Verifies that every locale file has exactly the same set of keys as en.json,
// that no value is empty, and that {{placeholders}} match between languages.
// Usage: node scripts/check-i18n.mjs   (exit code 1 on any mismatch)
import { readdirSync, readFileSync } from 'node:fs';
import path from 'node:path';

const dir = path.resolve(import.meta.dirname, '../src/i18n');
const files = readdirSync(dir).filter((f) => f.endsWith('.json'));

function flatten(obj, prefix = '', out = new Map()) {
  for (const [k, v] of Object.entries(obj)) {
    const key = prefix ? `${prefix}.${k}` : k;
    if (v && typeof v === 'object') flatten(v, key, out);
    else out.set(key, v);
  }
  return out;
}
const placeholders = (s) => [...String(s).matchAll(/\{\{\s*(\w+)\s*\}\}/g)].map((m) => m[1]).sort().join(',');

const locales = Object.fromEntries(
  files.map((f) => [path.basename(f, '.json'), flatten(JSON.parse(readFileSync(path.join(dir, f), 'utf8')))]),
);
const base = locales.en;
if (!base) {
  console.error('en.json missing');
  process.exit(1);
}

let problems = 0;
for (const [lang, keys] of Object.entries(locales)) {
  if (lang === 'en') continue;
  for (const k of base.keys()) {
    if (!keys.has(k)) {
      console.error(`[${lang}] missing key: ${k}`);
      problems++;
    } else if (placeholders(base.get(k)) !== placeholders(keys.get(k))) {
      console.error(`[${lang}] placeholder mismatch in ${k}: "${base.get(k)}" vs "${keys.get(k)}"`);
      problems++;
    }
  }
  for (const k of keys.keys()) {
    if (!base.has(k)) {
      console.error(`[${lang}] extra key not in en.json: ${k}`);
      problems++;
    }
  }
}
for (const [lang, keys] of Object.entries(locales)) {
  for (const [k, v] of keys) {
    if (typeof v !== 'string' || v.trim() === '') {
      console.error(`[${lang}] empty or non-string value: ${k}`);
      problems++;
    }
  }
}

// Every literal key used in the source (t('a.b'), key: 'a.b', 'errors.x') must exist in en.json
// (directly or as a plural form key_one/key_other).
function walk(d) {
  return readdirSync(d, { withFileTypes: true }).flatMap((e) =>
    e.isDirectory() ? walk(path.join(d, e.name)) : /\.(tsx?|jsx?)$/.test(e.name) ? [path.join(d, e.name)] : [],
  );
}
const used = new Set();
for (const file of walk(path.resolve(import.meta.dirname, '../src'))) {
  const src = readFileSync(file, 'utf8');
  for (const m of src.matchAll(/\bt\(\s*'([\w.-]+)'/g)) used.add(m[1]);
  for (const m of src.matchAll(/\bkey:\s*'([\w.-]+)'/g)) used.add(m[1]);
  for (const m of src.matchAll(/:\s*'((?:errors)\.[\w.-]+)'/g)) used.add(m[1]);
}
for (const k of used) {
  if (!base.has(k) && !base.has(`${k}_one`) && !base.has(`${k}_other`)) {
    console.error(`[src] key used in code but missing from en.json: ${k}`);
    problems++;
  }
}

if (problems) {
  console.error(`i18n check failed: ${problems} problem(s).`);
  process.exit(1);
}
console.log(`i18n OK: ${Object.keys(locales).join(', ')} share ${base.size} keys; ${used.size} literal keys used in src all exist.`);
