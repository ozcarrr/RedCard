// Small helpers for reading and validating request input.
import type { Request } from 'express';
import { badRequest, notFound } from './errors.ts';

export const DEFAULT_PAGE_SIZE = 20;
export const MAX_PAGE_SIZE = 100;

/** First value of a query-string parameter, trimmed; undefined if absent/empty. */
export function queryString(req: Request, name: string): string | undefined {
  let v: unknown = (req.query as Record<string, unknown>)[name];
  if (Array.isArray(v)) v = v[0];
  if (typeof v !== 'string') return undefined;
  const t = v.trim();
  return t === '' ? undefined : t;
}

/** Largest value of a PostgreSQL `int` (int4): every id and int column. */
export const MAX_INT4 = 2_147_483_647;

/**
 * Positive integer (1 … MAX_INT4) from a string, or undefined. Larger values
 * would overflow an `int` column in PostgreSQL and turn into a 500.
 */
export function toPositiveInt(raw: unknown): number | undefined {
  if (typeof raw === 'number') return Number.isSafeInteger(raw) && raw > 0 && raw <= MAX_INT4 ? raw : undefined;
  if (typeof raw !== 'string' || !/^\d{1,15}$/.test(raw)) return undefined;
  const n = Number(raw);
  return n > 0 && n <= MAX_INT4 ? n : undefined;
}

/** Route `:id` param as a positive integer; unknown/garbage ids are a 404. */
export function idParam(req: Request, name = 'id'): number {
  const id = toPositiveInt(req.params[name]);
  if (id === undefined) throw notFound();
  return id;
}

/** Optional positive-integer query parameter; 400 if present but invalid. */
export function queryInt(req: Request, name: string): number | undefined {
  const raw = queryString(req, name);
  if (raw === undefined) return undefined;
  const n = toPositiveInt(raw);
  if (n === undefined) throw badRequest(`"${name}" must be a positive integer`, 'INVALID_PARAM');
  return n;
}

export interface Pagination {
  page: number;
  pageSize: number;
  offset: number;
}

export function pagination(req: Request): Pagination {
  const page = queryInt(req, 'page') ?? 1;
  const pageSize = Math.min(queryInt(req, 'page_size') ?? DEFAULT_PAGE_SIZE, MAX_PAGE_SIZE);
  return { page, pageSize, offset: (page - 1) * pageSize };
}

export function isPlainObject(v: unknown): v is Record<string, unknown> {
  return typeof v === 'object' && v !== null && !Array.isArray(v);
}

/** The JSON body as an object (400 otherwise). */
export function body(req: Request): Record<string, unknown> {
  if (!isPlainObject(req.body)) throw badRequest('Expected a JSON object body', 'INVALID_BODY');
  return req.body;
}

/** Required/optional string field with length limits. */
export function stringField(
  obj: Record<string, unknown>,
  name: string,
  opts: { min?: number; max: number; required?: boolean; trim?: boolean },
): string | undefined {
  const v = obj[name];
  if (v === undefined || v === null) {
    if (opts.required) throw badRequest(`"${name}" is required`, 'VALIDATION_ERROR');
    return undefined;
  }
  if (typeof v !== 'string') throw badRequest(`"${name}" must be a string`, 'VALIDATION_ERROR');
  const s = opts.trim === false ? v : v.trim();
  const min = opts.min ?? (opts.required ? 1 : 0);
  if (s.length < min) throw badRequest(`"${name}" must be at least ${min} characters`, 'VALIDATION_ERROR');
  if (s.length > opts.max) throw badRequest(`"${name}" must be at most ${opts.max} characters`, 'VALIDATION_ERROR');
  return s;
}
