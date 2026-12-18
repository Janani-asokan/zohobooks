-- Attendance is a fingerprint feature, not a camera one. The selfie step is gone from check-in, so the shops
-- that were on "Selfie and location" are moved to location-only: the same check-in, minus the photo they no
-- longer get asked for. Selfies already taken stay on their marks and are still shown on the register.
UPDATE shops SET attendance_method = 'manual' WHERE attendance_method = 'face';

DO $$ BEGIN
  ALTER TABLE shops DROP CONSTRAINT IF EXISTS shops_attendance_method_check;
  ALTER TABLE shops ADD CONSTRAINT shops_attendance_method_check CHECK (attendance_method IN ('manual', 'biometric', 'thumb'));
END $$;
