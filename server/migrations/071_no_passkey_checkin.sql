-- Checking in asked staff to confirm with a Windows passkey PIN, which is a password by another name at a door
-- people walk through twice a day. Attendance proves who someone is with their finger on the shop's scanner,
-- so the passkey step is gone and the shops that were on it fall back to location-only.
UPDATE shops SET attendance_method = 'manual' WHERE attendance_method = 'biometric';

DO $$ BEGIN
  ALTER TABLE shops DROP CONSTRAINT IF EXISTS shops_attendance_method_check;
  ALTER TABLE shops ADD CONSTRAINT shops_attendance_method_check CHECK (attendance_method IN ('manual', 'thumb'));
END $$;
