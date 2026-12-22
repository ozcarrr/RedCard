-- v0.3 "Matchday": transfer bids and offers (docs/architecture.md §3, §5).
-- A manager offers money for a player in another manager's squad; the owner
-- (to_manager) accepts or rejects, the bidder (from_manager) may withdraw.
-- Accepting runs in one transaction in routes/offers.ts.

CREATE TABLE transfer_offers (
  id               serial PRIMARY KEY,
  player_id        integer NOT NULL REFERENCES players(id) ON DELETE CASCADE,
  from_manager_id  integer NOT NULL REFERENCES managers(id) ON DELETE CASCADE,
  to_manager_id    integer NOT NULL REFERENCES managers(id) ON DELETE CASCADE,
  amount           bigint NOT NULL CHECK (amount > 0),
  message          text CHECK (message IS NULL OR char_length(message) <= 280),
  status           text NOT NULL DEFAULT 'pending'
                   CHECK (status IN ('pending', 'accepted', 'rejected', 'withdrawn', 'expired')),
  created_at       timestamptz NOT NULL DEFAULT now(),
  decided_at       timestamptz,
  -- Why an accept failed on the buyer's side (the offer is then 'expired'). Shown to
  -- the bidder only; the seller just gets OFFER_UNAVAILABLE (routes/offers.ts).
  decline_reason   text CHECK (decline_reason IN ('BUYER_HAS_PLAYER', 'BUYER_SQUAD_FULL', 'INSUFFICIENT_BUDGET')),
  CHECK (from_manager_id <> to_manager_id)
);

-- Inbox (offers received) and outbox (offers sent), newest first.
CREATE INDEX transfer_offers_inbox_idx ON transfer_offers (to_manager_id, status, created_at DESC);
CREATE INDEX transfer_offers_outbox_idx ON transfer_offers (from_manager_id, status, created_at DESC);
-- Expiring the other pending offers for a player when one is accepted.
CREATE INDEX transfer_offers_player_pending_idx ON transfer_offers (player_id, to_manager_id) WHERE status = 'pending';
-- One pending offer per (player, bidder).
CREATE UNIQUE INDEX transfer_offers_one_pending_idx ON transfer_offers (player_id, from_manager_id) WHERE status = 'pending';
