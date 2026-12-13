-- Fingerprint templates are sealed at rest from here on (server/src/services/biometric.ts): AES-256-GCM under
-- BIOMETRIC_KEY, which lives in the environment rather than in Postgres, so a database dump or a restored backup
-- carries nothing a finger can be matched against. This column says which rows are sealed: 0 is a plaintext row
-- enrolled before the change, 1 is sealed. Reads handle both, so no one has to enrol a finger again.
ALTER TABLE attendance_thumbs ADD COLUMN IF NOT EXISTS template_v smallint NOT NULL DEFAULT 0;
