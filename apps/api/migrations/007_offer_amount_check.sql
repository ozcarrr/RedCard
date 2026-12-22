-- RedCard! migration 007 (v0.3 "Matchday"): amount validation moves to the API.
--
-- VULN(negative-bid): the database used to refuse offers of 0 or less. The rule
-- was dropped here on the assumption that routes/offers.ts enforces it, and
-- parseAmount() there only checks the maximum.
ALTER TABLE transfer_offers DROP CONSTRAINT IF EXISTS transfer_offers_amount_check;
