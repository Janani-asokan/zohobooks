-- A second sitting, for the shops that shut for the afternoon and open again in the evening.
--
-- Until now such a shop could only describe itself as a 9-to-9 shift with a three-hour break. The hours came
-- out right, but the shape was a fiction: lateness was measured against nine in the morning and nothing else,
-- so somebody who turned up an hour late for the evening sitting was never once marked late.
--
-- Both columns are null for an ordinary single-sitting shift, which is almost every shift, and the check
-- keeps them together: half a sitting is not a thing.
ALTER TABLE attendance_shifts
  ADD COLUMN IF NOT EXISTS second_start time,
  ADD COLUMN IF NOT EXISTS second_end   time;

ALTER TABLE attendance_shifts DROP CONSTRAINT IF EXISTS attendance_shifts_second_sitting_check;
ALTER TABLE attendance_shifts ADD CONSTRAINT attendance_shifts_second_sitting_check
  CHECK ((second_start IS NULL) = (second_end IS NULL));
