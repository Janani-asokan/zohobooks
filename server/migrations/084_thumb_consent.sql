-- The staff member's own agreement to having their fingerprint taken.
--
-- Our terms already tell every shop, in writing, that they must get explicit consent from staff before
-- enrolling fingerprints -- and the software then let them enrol without recording a word of it. A shop asked
-- to show they had consent had nothing to show, and neither did we. Under the DPDP Act a fingerprint is
-- personal data the shop is the Fiduciary for and we are the Processor of, so the consent has to be a record,
-- not an instruction in a policy nobody reads.
--
-- What is recorded is deliberately narrow: who agreed, when, which wording they were shown, and who was
-- standing there when they agreed. No fingerprint, no photograph, nothing about the person beyond the fact of
-- their agreement.
CREATE TABLE attendance_consents (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  shop_id uuid NOT NULL,
  user_id uuid NOT NULL,
  -- Which version of the notice the person was shown. The wording lives in shared/thumbConsent.ts; if it ever
  -- changes, an old consent still says truthfully what was agreed to.
  notice_version text NOT NULL,
  agreed_at timestamptz NOT NULL DEFAULT now(),
  -- The login that was at the screen when the person agreed: nearly always the owner, enrolling on their
  -- behalf at the shop's own scanner. Kept so a disputed consent has a name against it.
  witnessed_by uuid,
  witnessed_by_name text NOT NULL DEFAULT '',
  -- Set when the person takes their agreement back. Their stored fingerprints are deleted at the same moment.
  withdrawn_at timestamptz,
  withdrawn_note text NOT NULL DEFAULT '',
  created_at timestamptz NOT NULL DEFAULT now(),
  FOREIGN KEY (shop_id) REFERENCES shops(id),
  FOREIGN KEY (shop_id, user_id) REFERENCES users(shop_id, id)
);
-- One live consent per person. A withdrawn one stays on the record, which is the point of keeping it.
CREATE UNIQUE INDEX attendance_consents_live_uq ON attendance_consents (shop_id, user_id) WHERE withdrawn_at IS NULL;
CREATE INDEX attendance_consents_user_idx ON attendance_consents (shop_id, user_id);
CREATE INDEX attendance_consents_witness_idx ON attendance_consents (witnessed_by) WHERE witnessed_by IS NOT NULL;

DO $$
BEGIN
  ALTER TABLE attendance_consents ENABLE ROW LEVEL SECURITY;
  ALTER TABLE attendance_consents FORCE ROW LEVEL SECURITY;
  IF NOT EXISTS (SELECT 1 FROM pg_policies WHERE tablename = 'attendance_consents' AND policyname = 'tenant_isolation') THEN
    CREATE POLICY tenant_isolation ON attendance_consents
      USING (shop_id = nullif(current_setting('app.shop_id', true), '')::uuid)
      WITH CHECK (shop_id = nullif(current_setting('app.shop_id', true), '')::uuid);
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_policies WHERE tablename = 'attendance_consents' AND policyname = 'backup_read') THEN
    CREATE POLICY backup_read ON attendance_consents FOR SELECT USING (current_setting('app.backup_read', true) = 'on');
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_policies WHERE tablename = 'attendance_consents' AND policyname = 'platform_support') THEN
    CREATE POLICY platform_support ON attendance_consents
      USING (current_setting('app.platform', true) = 'on') WITH CHECK (current_setting('app.platform', true) = 'on');
  END IF;
END $$;

-- Anyone already enrolled did consent in the room -- a fingerprint cannot be taken from an unwilling hand on a
-- desk scanner -- but we have no record of the wording they were shown, and inventing one would be a lie. The
-- row says exactly that, so a shop can see which of their staff still need to be asked properly.
INSERT INTO attendance_consents (shop_id, user_id, notice_version, agreed_at, witnessed_by_name)
SELECT DISTINCT t.shop_id, t.user_id, 'before-consent-was-recorded', min(t.created_at), 'Not recorded'
  FROM attendance_thumbs t
 WHERE t.removed_at IS NULL
 GROUP BY t.shop_id, t.user_id
ON CONFLICT DO NOTHING;
