-- Add-ons a shop buys for itself, paid online, alongside the licence payments already recorded here.
-- One table keeps one payment history and one invoice series, which is what the GST rules want anyway.

ALTER TABLE subscription_payments ADD COLUMN IF NOT EXISTS kind text NOT NULL DEFAULT 'license';
ALTER TABLE subscription_payments DROP CONSTRAINT IF EXISTS subscription_payments_kind_check;
ALTER TABLE subscription_payments ADD CONSTRAINT subscription_payments_kind_check CHECK (kind IN ('license', 'addon'));

-- Which add-on, at which level. Null for a licence payment.
ALTER TABLE subscription_payments ADD COLUMN IF NOT EXISTS feature_key text;
ALTER TABLE subscription_payments ADD COLUMN IF NOT EXISTS feature_level text;

ALTER TABLE subscription_payments DROP CONSTRAINT IF EXISTS subscription_payments_addon_check;
ALTER TABLE subscription_payments ADD CONSTRAINT subscription_payments_addon_check
  CHECK (kind <> 'addon' OR (feature_key IS NOT NULL AND feature_level IS NOT NULL));

CREATE INDEX IF NOT EXISTS subscription_payments_feature_idx ON subscription_payments (shop_id, feature_key) WHERE feature_key IS NOT NULL;
