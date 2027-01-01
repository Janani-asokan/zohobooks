-- Whether a delivery address in another state moved the place of supply.
--
-- The law splits on who actually receives the goods, which an address cannot tell us. Goods moved to the
-- buyer's own premises elsewhere end their journey there, so the place of supply is that state (IGST Act
-- s.10(1)(a)); goods handed to a third person on the buyer's instruction are deemed received by the buyer,
-- so it stays where the buyer is (s.10(1)(b)). The invoice now asks.
--
-- Every invoice already issued defaults to 'bill_to', which is exactly how it was billed, so nothing that
-- has been given to a customer or filed in a return changes meaning.
ALTER TABLE invoices ADD COLUMN IF NOT EXISTS pos_basis text NOT NULL DEFAULT 'bill_to';
