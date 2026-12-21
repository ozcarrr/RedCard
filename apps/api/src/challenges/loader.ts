// Loads and validates challenge definitions from challenges/*.yaml
// (schema: CONTRIBUTING.md "Challenge definition schema"). Invalid files throw,
// so a broken challenge stops the server at startup instead of failing silently.
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { parse } from 'yaml';
import { CHALLENGES_DIR } from '../paths.ts';

export const CATEGORIES = [
  'broken-access-control',
  'injection',
  'xss',
  'ssrf',
  'csrf',
  'authentication',
  'cryptographic-failures',
  'mass-assignment',
  'business-logic',
  'race-condition',
  'insecure-upload',
  'error-handling',
  'llm-prompt-injection',
  'llm-sensitive-disclosure',
  'llm-system-prompt-leakage',
  'llm-excessive-agency',
  'llm-improper-output-handling',
  'llm-unbounded-consumption',
  'llm-vector-embedding',
  'chain',
] as const;
export type ChallengeCategory = (typeof CATEGORIES)[number];

export interface Localized {
  en: string;
  es: string;
}

export interface ChallengeDefinition {
  id: string;
  title: Localized;
  category: ChallengeCategory;
  owasp: string[];
  difficulty: number;
  requires_llm: boolean;
  description: Localized;
  hints: Localized[];
  /** Path of the writeup. Server-side only: never sent to the browser. */
  spoiler: string;
}

const ID_RE = /^[a-z0-9]+(-[a-z0-9]+)*$/;
const OWASP_RE = /^(A(0[1-9]|10):2025|LLM(0[1-9]|10):2026)$/;
const KNOWN_KEYS = new Set([
  'id',
  'title',
  'category',
  'owasp',
  'difficulty',
  'requires_llm',
  'description',
  'hints',
  'spoiler',
]);

export class ChallengeValidationError extends Error {
  constructor(file: string, problems: string[]) {
    super(`Invalid challenge file ${file}:\n  - ${problems.join('\n  - ')}`);
    this.name = 'ChallengeValidationError';
  }
}

function isObject(v: unknown): v is Record<string, unknown> {
  return typeof v === 'object' && v !== null && !Array.isArray(v);
}

function localized(v: unknown, field: string, problems: string[]): Localized {
  if (!isObject(v)) {
    problems.push(`${field} must be an object with "en" and "es" strings`);
    return { en: '', es: '' };
  }
  for (const lang of ['en', 'es'] as const) {
    if (typeof v[lang] !== 'string' || (v[lang] as string).trim() === '') {
      problems.push(`${field}.${lang} must be a non-empty string`);
    }
  }
  return { en: String(v.en ?? ''), es: String(v.es ?? '') };
}

/** Parses and validates one YAML document. `fileName` is used for messages and the id check. */
export function parseChallenge(source: string, fileName: string): ChallengeDefinition {
  let doc: unknown;
  try {
    doc = parse(source);
  } catch (err) {
    throw new ChallengeValidationError(fileName, [`YAML syntax error: ${(err as Error).message}`]);
  }
  if (!isObject(doc)) throw new ChallengeValidationError(fileName, ['top level must be a mapping']);

  const problems: string[] = [];
  for (const key of Object.keys(doc)) {
    if (!KNOWN_KEYS.has(key)) problems.push(`unknown key "${key}"`);
  }

  const id = doc.id;
  const expectedId = path.basename(fileName).replace(/\.ya?ml$/, '');
  if (typeof id !== 'string' || !ID_RE.test(id)) problems.push('id must be a kebab-case string');
  else if (id !== expectedId) problems.push(`id "${id}" must match the file name "${expectedId}"`);

  const title = localized(doc.title, 'title', problems);
  const description = localized(doc.description, 'description', problems);

  if (typeof doc.category !== 'string' || !(CATEGORIES as readonly string[]).includes(doc.category)) {
    problems.push(`category must be one of: ${CATEGORIES.join(', ')}`);
  }

  const owasp = doc.owasp;
  if (!Array.isArray(owasp) || owasp.length === 0) {
    problems.push('owasp must be a non-empty list, e.g. ["A01:2025"]');
  } else {
    for (const o of owasp) {
      if (typeof o !== 'string' || !OWASP_RE.test(o)) {
        problems.push(`owasp entry ${JSON.stringify(o)} must look like A01:2025 or LLM01:2026`);
      }
    }
  }

  const difficulty = doc.difficulty;
  if (typeof difficulty !== 'number' || !Number.isInteger(difficulty) || difficulty < 1 || difficulty > 6) {
    problems.push('difficulty must be an integer from 1 to 6');
  }

  if (typeof doc.requires_llm !== 'boolean') problems.push('requires_llm must be true or false');

  const hints: Localized[] = [];
  if (!Array.isArray(doc.hints) || doc.hints.length === 0) {
    problems.push('hints must be a non-empty list of { en, es }');
  } else {
    doc.hints.forEach((h, i) => hints.push(localized(h, `hints[${i}]`, problems)));
  }

  if (typeof doc.spoiler !== 'string' || !/^docs\/spoilers\/[a-z0-9-]+\.md$/.test(doc.spoiler)) {
    problems.push('spoiler must be a path like docs/spoilers/<id>.md');
  }

  if (problems.length > 0) throw new ChallengeValidationError(fileName, problems);

  return {
    id: id as string,
    title,
    category: doc.category as ChallengeCategory,
    owasp: owasp as string[],
    difficulty: difficulty as number,
    requires_llm: doc.requires_llm as boolean,
    description,
    hints,
    spoiler: doc.spoiler as string,
  };
}

/** Reads every challenges/*.yaml, sorted by difficulty then id. Throws on any invalid file. */
export function loadChallengeDefinitions(dir: string = CHALLENGES_DIR): ChallengeDefinition[] {
  if (!existsSync(dir)) {
    console.warn(`[challenges] directory ${dir} not found: no challenges loaded`);
    return [];
  }
  const files = readdirSync(dir)
    .filter((f) => /\.ya?ml$/.test(f))
    .sort();
  const defs = files.map((f) => parseChallenge(readFileSync(path.join(dir, f), 'utf8'), f));
  const seen = new Set<string>();
  for (const d of defs) {
    if (seen.has(d.id)) throw new Error(`Duplicate challenge id "${d.id}" in ${dir}`);
    seen.add(d.id);
  }
  return defs.sort((a, b) => a.difficulty - b.difficulty || a.id.localeCompare(b.id));
}

let cache: ChallengeDefinition[] | undefined;

/** Cached definitions from CHALLENGES_DIR (loaded on first use). */
export function getChallengeDefinitions(): ChallengeDefinition[] {
  cache ??= loadChallengeDefinitions();
  return cache;
}

export function getChallengeDefinition(id: string): ChallengeDefinition | undefined {
  return getChallengeDefinitions().find((d) => d.id === id);
}
