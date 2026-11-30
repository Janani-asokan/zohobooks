-- Thumb (fingerprint) attendance at a shared kiosk, and punch SMS to the owner.
--
-- A kiosk is the shop's tablet or PC with a USB / Type-C thumb scanner. The owner opens it once with a kiosk link;
-- the device then keeps only a kiosk key that can do nothing but mark attendance at its branch (not a login).
-- Each staff member is linked to the scanner by a scanner ID: the number the scanner reports for their finger
-- (scanners that match fingerprints themselves) or, for scanners that only read the print, a template kept here and
-- matched on the kiosk (template, ISO 19794-2). The fingerprint image itself is never stored.

CREATE TABLE IF NOT EXISTS attendance_kiosks (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  shop_id uuid NOT NULL REFERENCES shops(id) ON DELETE RESTRICT,
  branch_id uuid,
  label text NOT NULL DEFAULT '',
  key_hash text NOT NULL UNIQUE,            -- sha256 of the kiosk key; the key itself is only on the device
  created_by uuid,
  created_at timestamptz NOT NULL DEFAULT now(),
  last_seen_at timestamptz,
  revoked_at timestamptz,
  UNIQUE (shop_id, id),
  FOREIGN KEY (shop_id, branch_id) REFERENCES branches (shop_id, id) ON DELETE RESTRICT
);
CREATE INDEX IF NOT EXISTS attendance_kiosks_shop_idx ON attendance_kiosks (shop_id);

CREATE TABLE IF NOT EXISTS attendance_thumbs (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  shop_id uuid NOT NULL REFERENCES shops(id) ON DELETE RESTRICT,
  user_id uuid NOT NULL,
  scanner_id text NOT NULL,                 -- the ID the scanner reports for this finger (or a code we give it)
  finger text NOT NULL DEFAULT '',          -- e.g. "Right thumb"
  template bytea,                           -- only for scanners that need matching on the kiosk
  created_at timestamptz NOT NULL DEFAULT now(),
  removed_at timestamptz,
  UNIQUE (shop_id, id),
  FOREIGN KEY (shop_id, user_id) REFERENCES users (shop_id, id) ON DELETE RESTRICT
);
CREATE UNIQUE INDEX IF NOT EXISTS attendance_thumbs_scanner_uq ON attendance_thumbs (shop_id, scanner_id) WHERE removed_at IS NULL;
CREATE INDEX IF NOT EXISTS attendance_thumbs_user_idx ON attendance_thumbs (shop_id, user_id);

ALTER TABLE attendance_marks ADD COLUMN IF NOT EXISTS kiosk_id uuid;
DO $$ BEGIN
  ALTER TABLE attendance_marks ADD CONSTRAINT attendance_marks_kiosk_fk FOREIGN KEY (shop_id, kiosk_id) REFERENCES attendance_kiosks (shop_id, id) ON DELETE RESTRICT;
EXCEPTION WHEN duplicate_object THEN NULL; END $$;
CREATE INDEX IF NOT EXISTS attendance_marks_kiosk_idx ON attendance_marks (shop_id, kiosk_id) WHERE kiosk_id IS NOT NULL;
ALTER TABLE attendance_marks DROP CONSTRAINT IF EXISTS attendance_marks_method_check;
ALTER TABLE attendance_marks ADD CONSTRAINT attendance_marks_method_check CHECK (method IN ('biometric', 'selfie', 'location', 'manual', 'thumb'));

-- SMS to the owner when staff punch in / out: {"on": true, "to": "9876543210"} (empty "to" = the owner's mobile).
ALTER TABLE shops ADD COLUMN IF NOT EXISTS attendance_sms jsonb;

-- attendance_kiosks is read by its key before the shop is known (like public_links), so it has no row-level security;
-- every query on it names the shop. The thumb links are shop data like the marks.
DO $$
BEGIN
  ALTER TABLE attendance_thumbs ENABLE ROW LEVEL SECURITY;
  ALTER TABLE attendance_thumbs FORCE ROW LEVEL SECURITY;
  IF NOT EXISTS (SELECT 1 FROM pg_policies WHERE tablename = 'attendance_thumbs' AND policyname = 'tenant_isolation') THEN
    CREATE POLICY tenant_isolation ON attendance_thumbs
      USING (shop_id = nullif(current_setting('app.shop_id', true), '')::uuid)
      WITH CHECK (shop_id = nullif(current_setting('app.shop_id', true), '')::uuid);
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_policies WHERE tablename = 'attendance_thumbs' AND policyname = 'backup_read') THEN
    CREATE POLICY backup_read ON attendance_thumbs FOR SELECT USING (current_setting('app.backup_read', true) = 'on');
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_policies WHERE tablename = 'attendance_thumbs' AND policyname = 'platform_support') THEN
    CREATE POLICY platform_support ON attendance_thumbs
      USING (current_setting('app.platform', true) = 'on') WITH CHECK (current_setting('app.platform', true) = 'on');
  END IF;
END $$;
