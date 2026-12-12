-- Enrol codes for the attendance kiosk used to live in a Map in the app's memory, so every restart or deploy threw
-- away codes the owner had just made, and a second app instance never saw them at all. They live here instead:
-- one use, 15 minutes, and the row is deleted when it is used. Nothing personal is in it: a six-digit code, which
-- shop it belongs to, and who it is for.
CREATE TABLE IF NOT EXISTS attendance_enrol_codes (
  code text PRIMARY KEY,
  shop_id uuid NOT NULL REFERENCES shops(id) ON DELETE RESTRICT,
  user_id uuid NOT NULL,
  finger text NOT NULL DEFAULT '',
  created_at timestamptz NOT NULL DEFAULT now(),
  expires_at timestamptz NOT NULL,
  UNIQUE (shop_id, code),
  FOREIGN KEY (shop_id, user_id) REFERENCES users (shop_id, id) ON DELETE RESTRICT
);
CREATE INDEX IF NOT EXISTS attendance_enrol_codes_expiry_idx ON attendance_enrol_codes (expires_at);

DO $$
BEGIN
  ALTER TABLE attendance_enrol_codes ENABLE ROW LEVEL SECURITY;
  ALTER TABLE attendance_enrol_codes FORCE ROW LEVEL SECURITY;
  IF NOT EXISTS (SELECT 1 FROM pg_policies WHERE tablename = 'attendance_enrol_codes' AND policyname = 'tenant_isolation') THEN
    CREATE POLICY tenant_isolation ON attendance_enrol_codes
      USING (shop_id = nullif(current_setting('app.shop_id', true), '')::uuid)
      WITH CHECK (shop_id = nullif(current_setting('app.shop_id', true), '')::uuid);
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_policies WHERE tablename = 'attendance_enrol_codes' AND policyname = 'backup_read') THEN
    CREATE POLICY backup_read ON attendance_enrol_codes FOR SELECT USING (current_setting('app.backup_read', true) = 'on');
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_policies WHERE tablename = 'attendance_enrol_codes' AND policyname = 'platform_support') THEN
    CREATE POLICY platform_support ON attendance_enrol_codes
      USING (current_setting('app.platform', true) = 'on') WITH CHECK (current_setting('app.platform', true) = 'on');
  END IF;
END $$;
