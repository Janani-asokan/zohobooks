-- 053 — screen recordings a shop sends to the support team from Support Hub → Record screen.
-- Kept in the database like attachments (small, compressed WebM; capped at 12 MB by the API). Kept 90 days.
CREATE TABLE IF NOT EXISTS support_recordings (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  shop_id uuid NOT NULL REFERENCES shops(id) ON DELETE RESTRICT,
  user_id uuid,
  user_name text NOT NULL DEFAULT '',
  page text NOT NULL DEFAULT '',
  note text NOT NULL DEFAULT '',
  mime text NOT NULL,
  size int NOT NULL CHECK (size > 0),
  duration_s int NOT NULL DEFAULT 0,
  data bytea NOT NULL,
  status text NOT NULL DEFAULT 'new' CHECK (status IN ('new', 'seen', 'done')),
  created_at timestamptz NOT NULL DEFAULT now(),
  seen_at timestamptz,
  FOREIGN KEY (shop_id, user_id) REFERENCES users (shop_id, id) ON DELETE RESTRICT
);
CREATE INDEX IF NOT EXISTS support_recordings_shop_idx ON support_recordings (shop_id, created_at DESC);
CREATE INDEX IF NOT EXISTS support_recordings_user_idx ON support_recordings (shop_id, user_id) WHERE user_id IS NOT NULL;
CREATE INDEX IF NOT EXISTS support_recordings_new_idx ON support_recordings (created_at DESC) WHERE status = 'new';
ALTER TABLE support_recordings ENABLE ROW LEVEL SECURITY;
ALTER TABLE support_recordings FORCE ROW LEVEL SECURITY;
DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_policies WHERE tablename = 'support_recordings' AND policyname = 'tenant_isolation') THEN
    CREATE POLICY tenant_isolation ON support_recordings
      USING (shop_id = nullif(current_setting('app.shop_id', true), '')::uuid)
      WITH CHECK (shop_id = nullif(current_setting('app.shop_id', true), '')::uuid);
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_policies WHERE tablename = 'support_recordings' AND policyname = 'backup_read') THEN
    CREATE POLICY backup_read ON support_recordings FOR SELECT USING (current_setting('app.backup_read', true) = 'on');
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_policies WHERE tablename = 'support_recordings' AND policyname = 'platform_support') THEN
    CREATE POLICY platform_support ON support_recordings
      USING (current_setting('app.platform', true) = 'on') WITH CHECK (current_setting('app.platform', true) = 'on');
  END IF;
END $$;
