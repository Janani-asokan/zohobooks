-- Duplicate-scan protection. A finger left on the glass, or a person tapping twice because the page looked
-- slow, must not become a check-out. How long the same person's next punch is treated as the same touch is
-- the owner's choice: the kiosk had a minute hard-coded, and the browser had nothing at all.
ALTER TABLE shops ADD COLUMN IF NOT EXISTS punch_debounce_seconds int NOT NULL DEFAULT 60;
ALTER TABLE shops DROP CONSTRAINT IF EXISTS shops_punch_debounce_check;
ALTER TABLE shops ADD CONSTRAINT shops_punch_debounce_check CHECK (punch_debounce_seconds BETWEEN 0 AND 600);

-- "Do not renew this." The subscription, and each paid add-on, can be told to stop at the end of the period
-- already paid for. Nothing is deleted and nothing is switched off early: access runs to license_end (or the
-- add-on's ends_on) exactly as paid, no further renewal notice is sent, and the history stays.
ALTER TABLE shops ADD COLUMN IF NOT EXISTS renews boolean NOT NULL DEFAULT true;
ALTER TABLE shops ADD COLUMN IF NOT EXISTS renewal_stopped_at timestamptz;
ALTER TABLE shop_features ADD COLUMN IF NOT EXISTS renews boolean NOT NULL DEFAULT true;
ALTER TABLE shop_features ADD COLUMN IF NOT EXISTS renewal_stopped_at timestamptz;
