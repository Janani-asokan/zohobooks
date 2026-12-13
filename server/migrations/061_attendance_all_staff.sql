-- Every business on Corpus360 is run by its owner, and plenty of them want the whole team to see the register and
-- run the scanner rather than only the one login that signed up. This switch says so per shop: when it is on,
-- everyone in that business gets attendance.manage on top of whatever their role already carries. It is off by
-- default, because a shop that has added a salesman does not expect him to see everybody's check-ins until the
-- owner says so. The owner turns it on in Attendance -> Shifts & setup.
ALTER TABLE shops ADD COLUMN IF NOT EXISTS attendance_all_staff boolean NOT NULL DEFAULT false;
