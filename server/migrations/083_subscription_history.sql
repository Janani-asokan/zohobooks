-- Why a payment did not go through, and which plan ran over which dates.
--
-- Two gaps this closes. First, a subscription payment only ever went from 'created' to 'paid': a card that was
-- refused, or a UPI request the bank turned down, left the row sitting at 'created' for ever, indistinguishable
-- from a checkout somebody simply closed. A shop looking for "why did my payment fail" had nothing to look at,
-- and neither did support. Second, add-ons have kept a full history in shop_features since they existed, but
-- the plan itself kept none: nothing recorded that a shop was on Standard until March and Premium after it.
ALTER TABLE subscription_payments
  ADD COLUMN IF NOT EXISTS failed_at timestamptz,
  -- Cashfree's own words for what went wrong, kept verbatim. Shown to the shop and quotable to support.
  ADD COLUMN IF NOT EXISTS failure_reason text NOT NULL DEFAULT '',
  -- Cashfree's machine-readable code, for matching a case against their dashboard.
  ADD COLUMN IF NOT EXISTS failure_code text NOT NULL DEFAULT '';
CREATE INDEX IF NOT EXISTS subscription_payments_shop_created_idx ON subscription_payments (shop_id, created_at DESC);

-- Each stretch of time the shop was on a plan: what it was, what it cost, and how the stretch came about.
CREATE TABLE subscription_periods (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  shop_id uuid NOT NULL REFERENCES shops(id),
  plan_id text NOT NULL,
  starts_on date NOT NULL,
  ends_on date NOT NULL,
  cycle text NOT NULL DEFAULT 'yearly',
  -- 'trial', 'paid' (a gateway payment), 'recorded' (the provider took the money another way), 'granted'
  -- (support extended it), 'migrated' (written when this table was first created, from what was already known).
  source text NOT NULL,
  amount numeric(12,2) NOT NULL DEFAULT 0,
  tax_amount numeric(12,2) NOT NULL DEFAULT 0,
  -- The payment that bought this stretch, where there was one.
  payment_id uuid REFERENCES subscription_payments(id),
  note text NOT NULL DEFAULT '',
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX subscription_periods_shop_idx ON subscription_periods (shop_id, starts_on DESC);
CREATE INDEX subscription_periods_payment_idx ON subscription_periods (payment_id) WHERE payment_id IS NOT NULL;

DO $$
BEGIN
  ALTER TABLE subscription_periods ENABLE ROW LEVEL SECURITY;
  ALTER TABLE subscription_periods FORCE ROW LEVEL SECURITY;
  IF NOT EXISTS (SELECT 1 FROM pg_policies WHERE tablename = 'subscription_periods' AND policyname = 'tenant_isolation') THEN
    CREATE POLICY tenant_isolation ON subscription_periods
      USING (shop_id = nullif(current_setting('app.shop_id', true), '')::uuid)
      WITH CHECK (shop_id = nullif(current_setting('app.shop_id', true), '')::uuid);
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_policies WHERE tablename = 'subscription_periods' AND policyname = 'backup_read') THEN
    CREATE POLICY backup_read ON subscription_periods FOR SELECT USING (current_setting('app.backup_read', true) = 'on');
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_policies WHERE tablename = 'subscription_periods' AND policyname = 'platform_support') THEN
    CREATE POLICY platform_support ON subscription_periods
      USING (current_setting('app.platform', true) = 'on') WITH CHECK (current_setting('app.platform', true) = 'on');
  END IF;
END $$;

-- What is already known is written in, so the history does not start empty for a shop that has been paying for
-- years. Each settled payment is one stretch; its dates come from the period the payment itself recorded where
-- there is one, and from the plan's length where there is not.
INSERT INTO subscription_periods (shop_id, plan_id, starts_on, ends_on, cycle, source, amount, tax_amount, payment_id, note)
SELECT p.shop_id, p.plan_id,
       coalesce(p.period_start, (coalesce(p.paid_at, p.created_at))::date),
       coalesce(p.period_end, (coalesce(p.paid_at, p.created_at))::date + (p.years * 365)),
       p.cycle,
       CASE WHEN p.method = 'manual' THEN 'recorded' ELSE 'paid' END,
       p.amount, p.tax_amount, p.id,
       'Written when the history was first kept; the dates come from the payment.'
  FROM subscription_payments p
 WHERE p.status = 'paid' AND p.kind = 'license';

-- And the stretch the shop is in now, where no payment accounts for it -- a trial, or an extension support gave.
INSERT INTO subscription_periods (shop_id, plan_id, starts_on, ends_on, cycle, source, note)
SELECT s.id, s.plan_id, s.license_start, s.license_end,
       CASE WHEN s.billing_cycle = 'monthly' THEN 'monthly' ELSE 'yearly' END,
       CASE WHEN s.plan_id = 'trial' THEN 'trial' ELSE 'migrated' END,
       'Written when the history was first kept; the dates come from the licence itself.'
  FROM shops s
 WHERE NOT EXISTS (
   SELECT 1 FROM subscription_periods sp
    WHERE sp.shop_id = s.id AND sp.ends_on >= s.license_end AND sp.plan_id = s.plan_id);
