-- Which way an add-on is paid for, so a shop on monthly billing can have its add-ons fall due with its licence
-- instead of on a date of their own. Everything already granted stays yearly.
ALTER TABLE shop_features ADD COLUMN IF NOT EXISTS cycle text NOT NULL DEFAULT 'yearly';
ALTER TABLE shop_features DROP CONSTRAINT IF EXISTS shop_features_cycle_check;
ALTER TABLE shop_features ADD CONSTRAINT shop_features_cycle_check CHECK (cycle IN ('yearly', 'monthly'));
