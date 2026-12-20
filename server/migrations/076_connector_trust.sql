-- A paired local fingerprint connector: the Corpus360 service running on a shop's own computer.
--
-- Why this exists. A browser check-in used to carry a reading the PAGE had worked out from the scanner's
-- answer — a serial, a quality score and a SHA-256. The server had no way to tell that apart from sixty-four
-- characters somebody typed, so anyone who could open the developer tools could punch in without a finger.
-- That is precisely what "fingerprint required" is supposed to stop.
--
-- Now each computer with a scanner pairs once and is given a secret that never reaches the browser. The
-- connector signs every reading with it, and the server checks the signature. The page only carries the
-- signature from one to the other and cannot make one up.
CREATE TABLE IF NOT EXISTS attendance_connectors (
  id            uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  shop_id       uuid NOT NULL REFERENCES shops(id) ON DELETE RESTRICT,
  label         text NOT NULL,
  -- The shared secret, sealed with the biometric key exactly as a fingerprint template is.
  secret        bytea NOT NULL,
  secret_v      int NOT NULL DEFAULT 0,
  created_by    uuid REFERENCES users(id) ON DELETE RESTRICT,
  created_at    timestamptz NOT NULL DEFAULT now(),
  last_seen_at  timestamptz,
  last_serial   text NOT NULL DEFAULT '',
  revoked_at    timestamptz,
  -- So a mark can point at a connector and the pair must belong to the same business.
  UNIQUE (shop_id, id)
);
CREATE INDEX IF NOT EXISTS attendance_connectors_shop ON attendance_connectors (shop_id) WHERE revoked_at IS NULL;
CREATE INDEX IF NOT EXISTS attendance_connectors_by ON attendance_connectors (created_by);

-- One-use pairing codes, the same shape as the enrolment codes the kiosk uses: typed on the computer with the
-- scanner, good for 15 minutes, and spent the moment the connector collects its secret.
CREATE TABLE IF NOT EXISTS attendance_pair_codes (
  code        text PRIMARY KEY,
  shop_id     uuid NOT NULL REFERENCES shops(id) ON DELETE RESTRICT,
  label       text NOT NULL,
  created_by  uuid REFERENCES users(id) ON DELETE RESTRICT,
  created_at  timestamptz NOT NULL DEFAULT now(),
  expires_at  timestamptz NOT NULL,
  used_at     timestamptz
);
CREATE INDEX IF NOT EXISTS attendance_pair_codes_shop ON attendance_pair_codes (shop_id);
CREATE INDEX IF NOT EXISTS attendance_pair_codes_by ON attendance_pair_codes (created_by);

-- Whether the reading behind a punch was signed by a paired connector, or came from a kiosk holding its own
-- key. A punch that proves nothing is not shown as a fingerprint-authenticated one.
ALTER TABLE attendance_marks ADD COLUMN IF NOT EXISTS rd_verified boolean NOT NULL DEFAULT false;
ALTER TABLE attendance_marks ADD COLUMN IF NOT EXISTS connector_id uuid;
DO $$
BEGIN
  ALTER TABLE attendance_marks ADD CONSTRAINT attendance_marks_connector_fk
    FOREIGN KEY (shop_id, connector_id) REFERENCES attendance_connectors (shop_id, id) ON DELETE RESTRICT;
EXCEPTION WHEN duplicate_object THEN NULL; END $$;
CREATE INDEX IF NOT EXISTS attendance_marks_connector_idx ON attendance_marks (shop_id, connector_id) WHERE connector_id IS NOT NULL;
-- Punches made on a kiosk were always posted with the kiosk's own key, so they were proof all along.
UPDATE attendance_marks SET rd_verified = true WHERE method = 'thumb' AND kiosk_id IS NOT NULL;

-- Both of these are read before the shop is known, by a code typed on a computer or by the connector id on a
-- reading, exactly as attendance_kiosks is read by its kiosk key — so neither carries row-level security and
-- every query on them names the shop itself. attendance_connectors is also read outside a shop transaction,
-- when a signature is checked before the punch is written.
