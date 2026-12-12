-- Closes one account the way the owner's own "My account → Close this shop" does, for when they cannot sign in to
-- do it themselves. Run it as:
--
--   psql "$DATABASE_URL" -v acct=someone@example.com -f scripts/close-account.sql
--
-- Everyone is signed out, the mobile numbers are freed straight away (a number is a sign-in identity, so it has to
-- be usable for a new account at once), and the shop is restorable for 30 days. The hourly job then erases the
-- names, emails and passwords. Bills and accounts are kept until records_until, as GST law requires.
\set ON_ERROR_STOP on
\if :{?acct}
\else
\echo 'Give the login: psql ... -v acct=someone@example.com -f scripts/close-account.sql'
\quit
\endif

BEGIN;

CREATE TEMP TABLE t ON COMMIT DROP AS
SELECT u.shop_id AS id FROM users u
 WHERE lower(u.email) = lower(:'acct') AND u.active AND u.email NOT LIKE '%@deleted.invalid';

DO $$ BEGIN
  IF (SELECT count(*) FROM t) <> 1 THEN
    RAISE EXCEPTION 'Expected one live login for that address, found %. Nothing was changed.', (SELECT count(*) FROM t);
  END IF;
END $$;

-- GST law (CGST Act s.36): 72 months from the due date of the annual return for the year the shop closed in.
UPDATE shops SET active = false, deletion_requested_at = now(), deletion_reason = 'Closed on the owner''s request',
    records_until = make_date(
      extract(year FROM (CASE WHEN extract(month FROM current_date) >= 4 THEN current_date + interval '1 year' ELSE current_date END))::int + 6,
      12, 31)
  WHERE id IN (SELECT id FROM t);

DELETE FROM sessions WHERE principal_type = 'user'
   AND (principal_id IN (SELECT id FROM users WHERE shop_id IN (SELECT id FROM t)) OR active_shop_id IN (SELECT id FROM t));

-- The mobile numbers go now, so they can be used for a new account at once. A login that is also staff of another
-- live shop keeps its number.
UPDATE users u SET phone = '' WHERE u.shop_id IN (SELECT id FROM t) AND u.phone <> '' AND u.deleted_at IS NULL
   AND NOT EXISTS (SELECT 1 FROM user_shops us JOIN shops s ON s.id = us.shop_id
                    WHERE us.user_id = u.id AND us.shop_id <> u.shop_id AND s.active);
UPDATE shops SET phone = '' WHERE id IN (SELECT id FROM t);

SELECT s.name AS shop, s.active, s.deletion_requested_at::date AS closed_on, s.records_until, s.phone AS shop_phone
  FROM shops s WHERE s.id IN (SELECT id FROM t);
SELECT u.email, u.phone, u.active FROM users u WHERE u.shop_id IN (SELECT id FROM t) ORDER BY u.email;

COMMIT;
