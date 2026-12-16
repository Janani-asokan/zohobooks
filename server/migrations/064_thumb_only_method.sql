-- "Thumb scanner" as a check-in method in its own right.
--
-- A shop that punches on a fingerprint reader was still being asked for a selfie and the phone's own face unlock at
-- the Check in screen, because the only methods on offer piled one proof on the next. That is noise: the finger on
-- the glass is the proof. This method asks for nothing beyond the punch, and location stays optional as it always
-- was, so a shop with a reader at the counter has nothing else to do.
DO $$ BEGIN
  ALTER TABLE shops DROP CONSTRAINT IF EXISTS shops_attendance_method_check;
  ALTER TABLE shops ADD CONSTRAINT shops_attendance_method_check CHECK (attendance_method IN ('manual', 'face', 'biometric', 'thumb'));
EXCEPTION WHEN duplicate_object THEN NULL; END $$;
