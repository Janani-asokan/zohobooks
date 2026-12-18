-- The GST tax invoice a shop gets for its subscription. The Delivery policy promises one within 24 hours of
-- payment, so every paid row needs its own invoice number -- unique, and in an unbroken run within the financial
-- year, as GST law requires.
ALTER TABLE subscription_payments ADD COLUMN IF NOT EXISTS invoice_no text;
CREATE UNIQUE INDEX IF NOT EXISTS subscription_payments_invoice_no_uq ON subscription_payments (invoice_no) WHERE invoice_no IS NOT NULL;

-- When the invoice was raised, which is what the 24-hour promise is measured against.
ALTER TABLE subscription_payments ADD COLUMN IF NOT EXISTS invoiced_at timestamptz;

-- One counter per financial year. Numbers come from here rather than from max(invoice_no) + 1 so two payments
-- settling at the same moment can never be handed the same number.
CREATE TABLE IF NOT EXISTS license_invoice_counters (
  fy text PRIMARY KEY,
  last_no int NOT NULL DEFAULT 0
);
