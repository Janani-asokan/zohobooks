-- Cashfree replaces Razorpay for licence payments.
--
-- The old Razorpay rows stay exactly as they are: they are the shop's record of money it paid, and nothing about
-- a past payment changes because the gateway did. 'razorpay' therefore stays in the allowed methods even though
-- nothing writes it any more.
ALTER TABLE subscription_payments ADD COLUMN IF NOT EXISTS gateway_order_id text;
CREATE UNIQUE INDEX IF NOT EXISTS subscription_payments_gateway_order_uq ON subscription_payments (gateway_order_id) WHERE gateway_order_id IS NOT NULL;

ALTER TABLE subscription_payments DROP CONSTRAINT IF EXISTS subscription_payments_method_check;
ALTER TABLE subscription_payments ADD CONSTRAINT subscription_payments_method_check CHECK (method IN ('manual', 'razorpay', 'cashfree'));
