-- Gives one login every add-on, at its highest level, free, for two months: a test account that can reach all of
-- the product. It is one transaction, and it stops without changing anything unless exactly one live login has
-- the address given, so a mistyped address can never half-apply it.
--
--   psql -U ledgerly -d ledgerly -v acct=someone@example.com -f scripts/test-account.sql
--
-- On the droplet, through the database container:
--
--   docker compose --env-file /opt/corpus360/.env -f deploy/digitalocean/docker-compose.yml \
--     exec -T db psql -U ledgerly -d ledgerly -v acct=someone@example.com < scripts/test-account.sql
--
-- To take it back, end the rows it added: their note is 'Two-month test account'.
\set ON_ERROR_STOP on
\if :{?acct}
\else
\echo 'Give the login: psql ... -v acct=someone@example.com -f scripts/test-account.sql'
\quit
\endif

BEGIN;

CREATE TEMP TABLE t ON COMMIT DROP AS
SELECT u.shop_id AS id FROM users u
 WHERE lower(u.email) = lower(:'acct') AND u.active AND u.email NOT LIKE '%@deleted.invalid';

-- Stops here, changing nothing, unless exactly one live login has that address.
DO $$ BEGIN
  IF (SELECT count(*) FROM t) <> 1 THEN
    RAISE EXCEPTION 'Expected one live login for that address, found %. Nothing was changed.', (SELECT count(*) FROM t);
  END IF;
END $$;

-- Licence: two months from today, on the largest plan, and the shop switched on.
UPDATE shops SET
    license_end = current_date + 60,
    active = true,
    plan_id = (SELECT id FROM plans ORDER BY price_per_year DESC, sort DESC LIMIT 1),
    last_expiry_reminder = NULL
  WHERE id IN (SELECT id FROM t);

-- Close whatever is already on or asked for, so the one-active-row rule still holds after the insert.
UPDATE shop_features SET
    status = 'ended',
    ends_on = CASE WHEN starts_on < current_date THEN current_date - 1 ELSE ends_on END,
    decided_by = 'test setup', updated_at = now()
  WHERE shop_id IN (SELECT id FROM t) AND status IN ('active', 'requested');

-- Every add-on, each at its highest level, free, for the same two months.
INSERT INTO shop_features (shop_id, feature_key, level, status, source, starts_on, ends_on, monthly_price, note, decided_by)
SELECT t.id, f.key, f.level, 'active', 'complimentary', current_date, current_date + 60, 0, 'Two-month test account', 'test setup'
  FROM t, (VALUES
    ('quotes_orders',    'standard'),
    ('recurring',        'standard'),
    ('offers_loyalty',   'standard'),
    ('purchases',        'standard'),
    ('inventory_plus',   'standard'),
    ('accounting',       'standard'),
    ('tally',            'standard'),
    ('field',            'standard'),
    ('attendance',       'biometric'),
    ('hr',               'standard'),
    ('ai',               'plus'),
    ('extra_stores',     'plus5'),
    ('extra_warehouses', 'plus5'),
    ('extra_business',   'plus3')
  ) AS f(key, level);

SELECT s.name AS shop, s.license_end, p.name AS plan, p.max_users, p.max_branches, p.max_invoices_per_month
  FROM shops s JOIN plans p ON p.id = s.plan_id WHERE s.id IN (SELECT id FROM t);
SELECT feature_key, level, ends_on FROM shop_features
  WHERE shop_id IN (SELECT id FROM t) AND status = 'active' ORDER BY feature_key;

COMMIT;
