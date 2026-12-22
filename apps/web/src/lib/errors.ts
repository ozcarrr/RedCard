import type { TFunction } from 'i18next';
import { ApiError } from '../api/client.ts';

/** Error codes that get a translated message instead of the server's (English) text. */
const TRANSLATED_CODES: Record<string, string> = {
  NETWORK_ERROR: 'errors.network',
  LLM_DISABLED: 'errors.llmDisabled',
  LLM_RATE_LIMITED: 'errors.llmRateLimited',
  LLM_ERROR: 'errors.llmError',
  NOT_IMPLEMENTED: 'errors.notImplemented',
  INVALID_CREDENTIALS: 'errors.codes.INVALID_CREDENTIALS',
  USER_NOT_FOUND: 'errors.codes.USER_NOT_FOUND',
  WRONG_PASSWORD: 'errors.codes.WRONG_PASSWORD',
  ACCOUNT_EXISTS: 'errors.codes.ACCOUNT_EXISTS',
  INSUFFICIENT_FUNDS: 'errors.codes.INSUFFICIENT_FUNDS',
  SQUAD_FULL: 'errors.codes.SQUAD_FULL',
  SQUAD_TOO_LARGE: 'errors.codes.SQUAD_TOO_LARGE',
  ALREADY_LISTED: 'errors.codes.ALREADY_LISTED',
  ALREADY_IN_SQUAD: 'errors.codes.ALREADY_IN_SQUAD',
  LISTING_NOT_OPEN: 'errors.codes.LISTING_NOT_OPEN',
  CANNOT_BUY_OWN: 'errors.codes.CANNOT_BUY_OWN',
  PLAYER_NOT_IN_SQUAD: 'errors.codes.PLAYER_NOT_IN_SQUAD',
  BIO_TOO_LONG: 'errors.codes.BIO_TOO_LONG',
  // Transfer offers (/api/offers)
  OFFER_NOT_PENDING: 'errors.codes.OFFER_NOT_PENDING',
  INSUFFICIENT_BUDGET: 'errors.codes.INSUFFICIENT_BUDGET',
  PLAYER_MOVED: 'errors.codes.PLAYER_MOVED',
  OWN_PLAYER: 'errors.codes.OWN_PLAYER',
  PLAYER_NOT_OWNED: 'errors.codes.PLAYER_NOT_OWNED',
  NOT_PLAYER_OWNER: 'errors.codes.NOT_PLAYER_OWNER',
  OWNER_REQUIRED: 'errors.codes.OWNER_REQUIRED',
  OFFER_LIMIT_REACHED: 'errors.codes.OFFER_LIMIT_REACHED',
  OFFER_ALREADY_PENDING: 'errors.codes.OFFER_ALREADY_PENDING',
  OFFER_UNAVAILABLE: 'errors.codes.OFFER_UNAVAILABLE',
};

/** Turns any thrown value into a message suitable for the UI. */
export function describeError(err: unknown, t: TFunction): string {
  if (err instanceof ApiError) {
    const key = TRANSLATED_CODES[err.code.toUpperCase()];
    if (key) return t(key);
    if (err.message) return err.message;
    if (err.status === 401) return t('errors.unauthorized');
    if (err.status === 403) return t('errors.forbidden');
    if (err.status === 404) return t('errors.notFound');
    if (err.status === 501) return t('errors.notImplemented');
    return t('errors.http', { status: err.status });
  }
  if (err instanceof Error && err.message) return err.message;
  return t('errors.unknown');
}
