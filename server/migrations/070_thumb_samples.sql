-- A finger is now registered from several reads rather than one. Each read is its own row, because matching
-- runs against every row and three impressions of the same thumb match far more reliably than one; the rows
-- made in a single sitting share an enrol_group so the screen shows them as one finger and removing it
-- removes all of them.
ALTER TABLE attendance_thumbs ADD COLUMN IF NOT EXISTS enrol_group uuid;
UPDATE attendance_thumbs SET enrol_group = id WHERE enrol_group IS NULL;
-- A default, so a row written by any other path still belongs to a group of its own and can be removed by it.
ALTER TABLE attendance_thumbs ALTER COLUMN enrol_group SET DEFAULT gen_random_uuid();
ALTER TABLE attendance_thumbs ALTER COLUMN enrol_group SET NOT NULL;
CREATE INDEX IF NOT EXISTS attendance_thumbs_group_idx ON attendance_thumbs (shop_id, enrol_group);
