-- Check-ins made with a UIDAI Registered Device fingerprint scanner (Mantra MFS110 and the like, "RD Service"), and
-- the walkthroughs a person has already seen, so a guide never opens twice for them.

-- The RD Service hands back a block only UIDAI can read, so it proves a live finger was placed on that particular
-- registered scanner at that moment -- not whose finger it is. We keep the scanner's serial and a fingerprint of the
-- capture, so the same capture can never be sent twice.
ALTER TABLE attendance_marks ADD COLUMN IF NOT EXISTS rd_serial text;
ALTER TABLE attendance_marks ADD COLUMN IF NOT EXISTS rd_hash text;
CREATE UNIQUE INDEX IF NOT EXISTS attendance_marks_rd_hash_idx ON attendance_marks (shop_id, rd_hash) WHERE rd_hash IS NOT NULL;
ALTER TABLE attendance_marks DROP CONSTRAINT IF EXISTS attendance_marks_method_check;
ALTER TABLE attendance_marks ADD CONSTRAINT attendance_marks_method_check CHECK (method IN ('biometric', 'selfie', 'location', 'manual', 'thumb', 'rd'));

-- Walkthroughs this person has seen. Kept with the user, not in the browser, so clearing the app's storage, a new
-- phone or a second computer doesn't start them again.
ALTER TABLE users ADD COLUMN IF NOT EXISTS seen_guides text[] NOT NULL DEFAULT '{}';
