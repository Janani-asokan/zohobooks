-- The financial year a shop is working in, and the ones it has closed.
--
-- Nothing is moved and nothing is deleted when a year ends: "archive" here means the screens stop showing
-- last year's papers by default, not that the rows go anywhere. Every row stays exactly where it is, in the
-- same tables, found by the same searches and counted in the same reports -- which is what the books require
-- and what anyone asking "what did we sell in 2024" needs.
--
-- What actually happens at the turn of the year is that the document numbers start again at 1. That is why a
-- shop needs a record of which year it is in: the counter key carries the year, so the year has to be a fact
-- the server knows rather than something each screen works out for itself.
CREATE TABLE financial_years (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  shop_id uuid NOT NULL REFERENCES shops(id),
  -- '2026-27', as shared/fy.ts writes it.
  fy text NOT NULL,
  opened_on date NOT NULL DEFAULT CURRENT_DATE,
  -- Set when the next year is opened. The latest open row is the year the shop is working in.
  closed_on date,
  opened_by uuid REFERENCES users(id),
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE UNIQUE INDEX financial_years_shop_fy_idx ON financial_years (shop_id, fy);
CREATE INDEX financial_years_opened_by_idx ON financial_years (opened_by) WHERE opened_by IS NOT NULL;
DO $$
BEGIN
  ALTER TABLE financial_years ENABLE ROW LEVEL SECURITY;
  ALTER TABLE financial_years FORCE ROW LEVEL SECURITY;
  IF NOT EXISTS (SELECT 1 FROM pg_policies WHERE tablename = 'financial_years' AND policyname = 'tenant_isolation') THEN
    CREATE POLICY tenant_isolation ON financial_years
      USING (shop_id = nullif(current_setting('app.shop_id', true), '')::uuid)
      WITH CHECK (shop_id = nullif(current_setting('app.shop_id', true), '')::uuid);
  END IF;
  -- Without this a backup would skip the table, and a restored shop would not know which year it is in.
  IF NOT EXISTS (SELECT 1 FROM pg_policies WHERE tablename = 'financial_years' AND policyname = 'backup_read') THEN
    CREATE POLICY backup_read ON financial_years FOR SELECT USING (current_setting('app.backup_read', true) = 'on');
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_policies WHERE tablename = 'financial_years' AND policyname = 'platform_support') THEN
    CREATE POLICY platform_support ON financial_years
      USING (current_setting('app.platform', true) = 'on') WITH CHECK (current_setting('app.platform', true) = 'on');
  END IF;
END $$;

-- Every existing shop is already trading in the current year; it simply has no row saying so. Written from
-- the platform's own start month so a shop that starts its year in January is not told it is in the wrong one.
INSERT INTO financial_years (shop_id, fy, opened_on)
SELECT s.id,
       to_char(d.y, 'FM0000') || '-' || to_char((d.y + 1) % 100, 'FM00'),
       greatest(s.created_at::date, make_date(d.y::int, c.fy_start_month, 1))
  FROM shops s
  CROSS JOIN LATERAL (SELECT (SELECT fy_start_month FROM platform_config WHERE id = 1) AS fy_start_month) c
  CROSS JOIN LATERAL (
    SELECT CASE WHEN extract(month FROM CURRENT_DATE) >= c.fy_start_month
                THEN extract(year FROM CURRENT_DATE) ELSE extract(year FROM CURRENT_DATE) - 1 END AS y
  ) d
ON CONFLICT DO NOTHING;

-- Carry each running series into a key that names the year.
--
-- Quotes, orders, challans, purchase orders, bills, payments, journals and transfers have been counting
-- straight up since the shop opened, under a key with no year in it. Starting their year-keyed counter at
-- zero would hand out QT-0001 a second time, to a different quote -- so the year's counter starts where the
-- old one had reached. This year's numbers carry on unbroken; the restart happens at the next turn of the
-- year, which is the point.
INSERT INTO counters (shop_id, key, value)
SELECT c.shop_id,
       c.key || ':' || (SELECT fy FROM financial_years f WHERE f.shop_id = c.shop_id AND f.closed_on IS NULL ORDER BY f.fy DESC LIMIT 1),
       c.value
  FROM counters c
 WHERE c.key IN ('qt', 'so', 'dc', 'po', 'bill', 'pm', 'journal', 'tr', 'adj')
   AND EXISTS (SELECT 1 FROM financial_years f WHERE f.shop_id = c.shop_id AND f.closed_on IS NULL)
ON CONFLICT (shop_id, key) DO NOTHING;
