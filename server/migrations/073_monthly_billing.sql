-- Monthly subscriptions, billed on calendar months: a shop that starts on the 20th pays to the last day of that
-- month, and every cycle after that runs from the 1st to the real last day of the month. Nothing here assumes 31.
--
-- The monthly rate is its own column in the price list, not a yearly price divided by twelve, because paying
-- month by month costs a little more than paying for the year. The super admin sets both.

ALTER TABLE plans ADD COLUMN IF NOT EXISTS price_per_month numeric(12,2) NOT NULL DEFAULT 0;

-- A starting point the super admin can change in Plans & pricing: the yearly price over twelve, plus a fifth,
-- rounded up to a whole hundred less one rupee (11999/yr -> 1199/month). Only for plans with no monthly price yet.
UPDATE plans SET price_per_month = ceil(price_per_year / 12 * 1.2 / 100) * 100 - 1
  WHERE price_per_month = 0 AND price_per_year > 0;

-- Which way this shop pays. 'yearly' is what every existing shop is on.
ALTER TABLE shops ADD COLUMN IF NOT EXISTS billing_cycle text NOT NULL DEFAULT 'yearly';
ALTER TABLE shops DROP CONSTRAINT IF EXISTS shops_billing_cycle_check;
ALTER TABLE shops ADD CONSTRAINT shops_billing_cycle_check CHECK (billing_cycle IN ('yearly', 'monthly'));

-- What each payment actually bought, so an invoice can say "1 Jan to 31 Jan" rather than guessing from the date.
ALTER TABLE subscription_payments ADD COLUMN IF NOT EXISTS cycle text NOT NULL DEFAULT 'yearly';
ALTER TABLE subscription_payments DROP CONSTRAINT IF EXISTS subscription_payments_cycle_check;
ALTER TABLE subscription_payments ADD CONSTRAINT subscription_payments_cycle_check CHECK (cycle IN ('yearly', 'monthly'));
ALTER TABLE subscription_payments ADD COLUMN IF NOT EXISTS period_start date;
ALTER TABLE subscription_payments ADD COLUMN IF NOT EXISTS period_end date;

-- The billing policy, set by the super admin and never guessed at in code: whether a part month at the start is
-- charged in proportion to the days left or as a whole month, and how long a monthly shop keeps working after a
-- renewal falls due.
ALTER TABLE platform_config ADD COLUMN IF NOT EXISTS billing jsonb;

-- A link the super admin can set for a download that is not ours to host — the scanner maker's own driver page.
ALTER TABLE app_downloads ADD COLUMN IF NOT EXISTS link_url text NOT NULL DEFAULT '';
