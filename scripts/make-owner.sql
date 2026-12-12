-- Makes one login an Owner of one business, for when it holds a lesser role there and so cannot reach
-- Settings -> Users & roles to fix it. An Owner holds every permission, Staff attendance included. Run it as:
--
--   psql "$DATABASE_URL" -v acct=someone@example.com -v shop='Aravind Computer Store' -f scripts/make-owner.sql
--
-- A login belongs to a business in one of two ways, and the two are not interchangeable:
--
--   * its HOME business, the users row itself (users.shop_id). Owner here means a second 'Owner' row in users for
--     that shop when it already has one, and runLicenseReminders (server/src/jobs.ts) joins users on
--     role = 'Owner' with no LIMIT, so the licence-expiry email would go out once per owner. The script says so
--     before it does it. Lookups that pick "the owner" singly (punch SMS, transfers) take the oldest row, so they
--     keep pointing at the original owner.
--   * a SHARED business, a user_shops row. Owner here changes nothing about users, so none of those lookups and
--     no job is affected. This is the cleaner of the two, and the script prefers it when the login has both.
--
-- Permissions are read fresh on every request, so the person only reloads the page; no sign-out is needed.
\set ON_ERROR_STOP on
\if :{?acct}
\else
\echo 'Give the login and the business: psql "$DATABASE_URL" -v acct=someone@example.com -v shop=''Aravind Computer Store'' -f scripts/make-owner.sql'
\quit
\endif
\if :{?shop}
\else
\echo 'Give the business too: -v shop=''Aravind Computer Store'''
\quit
\endif

BEGIN;

CREATE TEMP TABLE t ON COMMIT DROP AS
SELECT u.id AS user_id, s.id AS shop_id, s.name AS shop_name,
       (u.shop_id = s.id) AS is_home,
       us.role AS shared_role,
       CASE WHEN u.shop_id = s.id THEN u.role END AS home_role
  FROM users u
  JOIN shops s ON lower(s.name) = lower(:'shop')
  LEFT JOIN user_shops us ON us.user_id = u.id AND us.shop_id = s.id
 WHERE lower(u.email) = lower(:'acct') AND u.active AND u.email NOT LIKE '%@deleted.invalid';

DO $$
DECLARE n int; uid uuid; sid uuid; nm text; home bool; sh text; hm text; others int;
BEGIN
  SELECT count(*) INTO n FROM t;
  IF n <> 1 THEN
    RAISE EXCEPTION 'Expected one live login and one business by those names, found % pairs. Nothing was changed.', n;
  END IF;
  SELECT user_id, shop_id, shop_name, is_home, shared_role, home_role INTO uid, sid, nm, home, sh, hm FROM t;

  IF sh IS NULL AND NOT home THEN
    RAISE EXCEPTION 'That login has no access to "%" at all. Add it to the business first (Settings -> Users), then run this again.', nm;
  END IF;
  RAISE NOTICE 'Business "%": this login is %, holding the role "%".',
    nm, CASE WHEN sh IS NOT NULL THEN 'a member of it' ELSE 'at home in it' END, coalesce(sh, hm);

  IF coalesce(sh, hm) = 'Owner' THEN
    RAISE NOTICE 'Already an Owner there, so it already holds every permission. Nothing to change.';
    RAISE NOTICE 'If the attendance tabs are still missing, the session is in a DIFFERENT business -- check the name at the top of the page.';
    RETURN;
  END IF;

  -- Prefer the shared-membership route: it leaves the users table, and so every "the owner" lookup, alone.
  IF sh IS NOT NULL THEN
    UPDATE user_shops SET role = 'Owner' WHERE user_id = uid AND shop_id = sid;
    RAISE NOTICE 'Done, through the shared membership: role "%" -> "Owner". No users row changed, so punch SMS, transfers and the licence reminder are untouched.', sh;
  ELSE
    SELECT count(*) INTO others FROM users WHERE shop_id = sid AND role = 'Owner' AND active AND id <> uid;
    IF others > 0 THEN
      RAISE WARNING 'This business already has % other active Owner(s). Its licence-expiry email will now be sent once per owner (server/src/jobs.ts runLicenseReminders joins on role = Owner with no LIMIT).', others;
    END IF;
    UPDATE users SET role = 'Owner' WHERE id = uid;
    RAISE NOTICE 'Done, in the home business: role "%" -> "Owner".', hm;
  END IF;
  RAISE NOTICE 'Reload the Attendance page. Every tab will be there, "Shifts & setup" and the full "Thumb scanner" included.';
END $$;

COMMIT;
