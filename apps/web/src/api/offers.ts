/**
 * Transfer offers (docs/architecture.md §5, /api/offers). Kept in its own module so the
 * offers feature doesn't need to touch the shared endpoints/types files.
 */
import { request } from './client.ts';
import type { ManagerRef, Paginated } from './types.ts';

export const OFFER_STATUSES = ['pending', 'accepted', 'rejected', 'withdrawn', 'expired'] as const;
export type OfferStatus = (typeof OFFER_STATUSES)[number];
export type OfferBox = 'in' | 'out';
export const OFFER_MESSAGE_MAX = 280;
/** Why an accepted offer expired on the buyer's side. Only sent to the bidder. */
export const DECLINE_REASONS = ['BUYER_HAS_PLAYER', 'BUYER_SQUAD_FULL', 'INSUFFICIENT_BUDGET'] as const;
export type DeclineReason = (typeof DECLINE_REASONS)[number];

export interface TransferOffer {
  id: number;
  player: { id: number; display_name: string; position: string; overall: number; market_value: number; club_name: string | null };
  from_manager: ManagerRef | null;
  to_manager: ManagerRef | null;
  amount: number;
  message: string | null;
  status: OfferStatus;
  created_at: string | null;
  decided_at: string | null;
  /** Bidder only: set when the offer expired because of the buyer at accept time. */
  decline_reason: DeclineReason | null;
}

export interface OfferEligibility {
  player_id: number;
  /** The player is already in my squad. */
  in_my_squad: boolean;
  /** Managers I can make an offer to for this player. */
  owners: ManagerRef[];
  /** My pending offer for this player, if any. */
  pending_offer: TransferOffer | null;
}

export interface OfferSummary {
  pending_in: number;
  pending_out: number;
}

export interface OfferInput {
  player_id: number;
  amount: number;
  message?: string;
  to_manager_id?: number;
}

type Obj = Record<string, unknown>;
const obj = (v: unknown): Obj => (typeof v === 'object' && v !== null && !Array.isArray(v) ? (v as Obj) : {});
const num = (v: unknown, fallback = 0): number => (typeof v === 'number' && Number.isFinite(v) ? v : fallback);
const strOrNull = (v: unknown): string | null => (typeof v === 'string' ? v : null);

function ref(raw: unknown): ManagerRef | null {
  const o = obj(raw);
  if (typeof o.id !== 'number') return null;
  const username = strOrNull(o.username) ?? '';
  return { id: o.id, username, display_name: strOrNull(o.display_name) || username };
}

export function normalizeOffer(raw: unknown): TransferOffer {
  const o = obj(raw);
  const p = obj(o.player);
  const status = (OFFER_STATUSES as readonly unknown[]).includes(o.status) ? (o.status as OfferStatus) : 'pending';
  return {
    id: num(o.id),
    player: {
      id: num(p.id),
      display_name: strOrNull(p.display_name) ?? `#${num(p.id)}`,
      position: strOrNull(p.position) ?? '',
      overall: num(p.overall),
      market_value: num(p.market_value),
      club_name: strOrNull(obj(p.club).name),
    },
    from_manager: ref(o.from_manager),
    to_manager: ref(o.to_manager),
    amount: num(o.amount),
    message: strOrNull(o.message),
    status,
    created_at: strOrNull(o.created_at),
    decided_at: strOrNull(o.decided_at),
    decline_reason: (DECLINE_REASONS as readonly unknown[]).includes(o.decline_reason)
      ? (o.decline_reason as DeclineReason)
      : null,
  };
}

export async function getOffers(
  query: { box: OfferBox; status?: OfferStatus | 'all'; page?: number },
  signal?: AbortSignal,
): Promise<Paginated<TransferOffer>> {
  const raw = obj(await request('/api/offers', { query: { ...query }, signal }));
  const items = Array.isArray(raw.items) ? raw.items.map(normalizeOffer) : [];
  return {
    items,
    total: num(raw.total, items.length),
    page: num(raw.page, query.page ?? 1),
    page_size: num(raw.page_size, 20),
  };
}

export async function getOfferSummary(signal?: AbortSignal): Promise<OfferSummary> {
  const raw = obj(await request('/api/offers/summary', { signal }));
  return { pending_in: num(raw.pending_in), pending_out: num(raw.pending_out) };
}

export async function getOfferEligibility(playerId: number, signal?: AbortSignal): Promise<OfferEligibility> {
  const raw = obj(await request(`/api/offers/players/${playerId}`, { signal }));
  return {
    player_id: num(raw.player_id, playerId),
    in_my_squad: raw.in_my_squad === true,
    owners: Array.isArray(raw.owners) ? raw.owners.flatMap((o) => ref(o) ?? []) : [],
    pending_offer: raw.pending_offer ? normalizeOffer(raw.pending_offer) : null,
  };
}

export async function createOffer(input: OfferInput): Promise<TransferOffer> {
  return normalizeOffer(await request('/api/offers', { method: 'POST', body: input }));
}

/** Returns the accepted offer and the seller's (caller's) new budget. */
export async function acceptOffer(id: number): Promise<{ offer: TransferOffer; budget: number | null }> {
  const raw = obj(await request(`/api/offers/${id}/accept`, { method: 'POST' }));
  return { offer: normalizeOffer(raw.offer), budget: typeof raw.budget === 'number' ? raw.budget : null };
}

export async function rejectOffer(id: number): Promise<TransferOffer> {
  return normalizeOffer(await request(`/api/offers/${id}/reject`, { method: 'POST' }));
}

export async function withdrawOffer(id: number): Promise<TransferOffer> {
  return normalizeOffer(await request(`/api/offers/${id}/withdraw`, { method: 'POST' }));
}

/** Fired after an offer changes so the nav badge can refresh its pending count. */
export const OFFERS_CHANGED_EVENT = 'redcard:offers-changed';

export function notifyOffersChanged(): void {
  window.dispatchEvent(new Event(OFFERS_CHANGED_EVENT));
}
