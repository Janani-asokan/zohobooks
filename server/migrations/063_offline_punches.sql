-- Punches made while the device was offline.
--
-- A phone at a site with no signal, or the shop tablet when the broadband is down, keeps its punches on the device
-- and sends them when the connection returns. Three columns carry that:
--   client_ref  the device's own id for the punch. Unique per shop, so sending the same punch again (lost reply,
--               page refreshed, two tabs) saves it once and gives back the mark that is already there.
--   late_sync   true when the punch reached us well after it happened, so the owner can tell a live punch from one
--               the device had been holding. The register and the reports read the same, because `at` is the real time.
--   sent_at     when it actually arrived, for anyone asking how late that was.
ALTER TABLE attendance_marks ADD COLUMN IF NOT EXISTS client_ref text;
ALTER TABLE attendance_marks ADD COLUMN IF NOT EXISTS late_sync boolean NOT NULL DEFAULT false;
ALTER TABLE attendance_marks ADD COLUMN IF NOT EXISTS sent_at timestamptz;
CREATE UNIQUE INDEX IF NOT EXISTS attendance_marks_client_ref_idx ON attendance_marks (shop_id, client_ref) WHERE client_ref IS NOT NULL;
CREATE INDEX IF NOT EXISTS attendance_marks_late_idx ON attendance_marks (shop_id, day) WHERE late_sync;
