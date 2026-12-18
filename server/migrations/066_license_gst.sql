-- GST on the subscription itself. Every published policy says our prices exclude GST, so the tax is added at
-- checkout and has to be recorded alongside the price to make the tax invoice the Delivery policy promises.
-- Rows written before this charged no tax, and 0 is what they were actually charged.
ALTER TABLE subscription_payments ADD COLUMN IF NOT EXISTS tax_amount numeric(12,2) NOT NULL DEFAULT 0;

-- The shop's state code at the time of payment: place of supply for a service is where the customer is, and it
-- decides CGST + SGST against IGST on the invoice. Empty when the shop had not saved a state.
ALTER TABLE subscription_payments ADD COLUMN IF NOT EXISTS place_of_supply text NOT NULL DEFAULT '';
