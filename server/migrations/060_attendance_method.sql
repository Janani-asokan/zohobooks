-- Staff attendance is part of what every business gets, so the method a check-in must prove is no longer bought as a
-- feature level: the owner chooses it. 'manual' = location only, 'face' = selfie too, 'biometric' = fingerprint or
-- face unlock as well. New shops start at 'manual' so no one is locked out by a device without a fingerprint reader.
ALTER TABLE shops ADD COLUMN IF NOT EXISTS attendance_method text NOT NULL DEFAULT 'manual';

DO $$ BEGIN
  ALTER TABLE shops ADD CONSTRAINT shops_attendance_method_check CHECK (attendance_method IN ('manual', 'face', 'biometric'));
EXCEPTION WHEN duplicate_object THEN NULL; END $$;

-- Every shop keeps exactly what it has today: the level it was last given carries over as its chosen method.
UPDATE shops s SET attendance_method = f.level
  FROM shop_features f
  WHERE f.shop_id = s.id AND f.feature_key = 'attendance' AND f.status = 'active'
    AND f.starts_on <= current_date AND (f.ends_on IS NULL OR f.ends_on >= current_date)
    AND f.level IN ('manual', 'face', 'biometric');
