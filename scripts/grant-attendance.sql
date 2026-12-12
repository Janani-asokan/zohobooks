-- Gives one login the "Staff attendance" permission (attendance.manage) in one business, for when the owner
-- cannot reach Settings -> Users & roles to tick it themselves. Run it as:
--
--   psql "$DATABASE_URL" -v acct=someone@example.com -v shop='Aravind Computer Store' -f scripts/grant-attendance.sql
--
-- It prints the role that login holds in that business and its permissions before and after. A role's own matrix
-- REPLACES the built-in defaults rather than adding to them (see rolePermissions in shared/permissions.ts), so the
-- script starts from whatever the role effectively has today and adds the one permission; it never takes any away.
-- Nothing is changed for an Owner, who already holds everything. Permissions are read fresh on every request, so
-- the person only has to reload the page -- no sign-out needed.
\set ON_ERROR_STOP on
\if :{?acct}
\else
\echo 'Give the login and the business: psql "$DATABASE_URL" -v acct=someone@example.com -v shop=''Aravind Computer Store'' -f scripts/grant-attendance.sql'
\quit
\endif
\if :{?shop}
\else
\echo 'Give the business too: -v shop=''Aravind Computer Store'''
\quit
\endif

BEGIN;

-- The role comes from user_shops when the login is working in a business shared with it, and from users.role in
-- its own home business. A NULL role means this login has no access to that business at all.
CREATE TEMP TABLE t ON COMMIT DROP AS
SELECT u.id AS user_id, u.email, s.id AS shop_id, s.name AS shop_name,
       coalesce(us.role, CASE WHEN u.shop_id = s.id THEN u.role END) AS role
  FROM users u
  JOIN shops s ON lower(s.name) = lower(:'shop')
  LEFT JOIN user_shops us ON us.user_id = u.id AND us.shop_id = s.id
 WHERE lower(u.email) = lower(:'acct') AND u.active AND u.email NOT LIKE '%@deleted.invalid';

DO $$
DECLARE
  n int; r text; sid uuid; nm text; cur text[]; def text[]; nw text[];
  grantable text[] := ARRAY['sales.write','payments.write','customers.write','items.write','items.cost',
    'purchases.read','purchases.write','banking.read','banking.write','accounting.read','accounting.write',
    'reports.read','audit.read','field.view','attendance.manage','lending.read','lending.write','lending.collect',
    'licenses.read','licenses.write','licenses.override','hr.manage'];
BEGIN
  SELECT count(*) INTO n FROM t;
  IF n <> 1 THEN
    RAISE EXCEPTION 'Expected one live login and one business by those names, found % pairs. Nothing was changed.', n;
  END IF;
  SELECT role, shop_id, shop_name INTO r, sid, nm FROM t;

  IF r IS NULL THEN
    RAISE EXCEPTION 'That login has no access to "%" at all. Add it to the business first (Settings -> Users), then run this again.', nm;
  END IF;
  RAISE NOTICE 'Login holds the role "%" in "%".', r, nm;

  IF r = 'Owner' THEN
    RAISE NOTICE 'An Owner already holds every permission, Staff attendance included. Nothing to change.';
    RETURN;
  END IF;

  SELECT permissions INTO cur FROM role_permissions WHERE shop_id = sid AND role = r;
  -- The built-in defaults from shared/permissions.ts, used only when this business has not set its own matrix.
  def := CASE r
    WHEN 'Manager' THEN grantable
    WHEN 'Accountant' THEN ARRAY['sales.write','payments.write','customers.write','items.cost','purchases.read',
      'purchases.write','banking.read','banking.write','accounting.read','accounting.write','reports.read',
      'audit.read','lending.read','licenses.read']
    WHEN 'Sales Staff' THEN ARRAY['sales.write','payments.write','customers.write']
    WHEN 'Warehouse' THEN ARRAY['items.write','purchases.read','licenses.read']
    WHEN 'Collector' THEN ARRAY['lending.collect']
    WHEN 'Compliance Manager' THEN ARRAY['licenses.read','licenses.write','licenses.override','audit.read','reports.read']
    WHEN 'Viewer' THEN ARRAY['items.cost','purchases.read','banking.read','accounting.read','reports.read','lending.read','licenses.read']
    ELSE ARRAY[]::text[]
  END;

  RAISE NOTICE 'Permissions now: %', array_to_string(coalesce(cur, def), ', ');
  IF 'attendance.manage' = ANY (coalesce(cur, def)) THEN
    RAISE NOTICE 'That role already has Staff attendance in this business. Nothing to change.';
    RETURN;
  END IF;

  -- Keep only real, grantable permissions, so an old or misspelt entry cannot be carried forward.
  SELECT array_agg(p ORDER BY p) INTO nw FROM (
    SELECT DISTINCT unnest(coalesce(cur, def) || ARRAY['attendance.manage']) AS p
  ) x WHERE p = ANY (grantable);

  INSERT INTO role_permissions (shop_id, role, permissions) VALUES (sid, r, nw)
    ON CONFLICT (shop_id, role) DO UPDATE SET permissions = excluded.permissions, updated_at = now();
  RAISE NOTICE 'Permissions after: %', array_to_string(nw, ', ');
  RAISE NOTICE 'Done. Reload the Attendance page -- "Team today", "Attendance summary" for everyone and "Shifts & setup" will be there.';
END $$;

COMMIT;
