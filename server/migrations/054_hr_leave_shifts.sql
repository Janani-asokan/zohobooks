-- HR on top of staff attendance: shifts, holidays, leave and regularization.
--   * Shifts: working hours, grace for late arrival, break and weekly off days. One shift can be the default.
--   * Each person's shift and who they report to (their manager approves their leave and regularization).
--   * Holidays: the shop's holiday list.
--   * Leave types (paid or unpaid, with a yearly allowance) and leave requests (pending → approved / rejected).
--   * Regularization: a person asks to correct a day's check-in / check-out; once approved, the times are added as
--     marks made by hand, with the approver's name.

CREATE TABLE IF NOT EXISTS attendance_shifts (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  shop_id uuid NOT NULL REFERENCES shops(id) ON DELETE RESTRICT,
  name text NOT NULL CHECK (length(name) BETWEEN 1 AND 60),
  start_time time NOT NULL,
  end_time time NOT NULL,
  grace_min integer NOT NULL DEFAULT 10 CHECK (grace_min BETWEEN 0 AND 240),
  break_min integer NOT NULL DEFAULT 0 CHECK (break_min BETWEEN 0 AND 480),
  weekly_off smallint[] NOT NULL DEFAULT '{0}',   -- 0 = Sunday … 6 = Saturday
  is_default boolean NOT NULL DEFAULT false,
  created_at timestamptz NOT NULL DEFAULT now(),
  archived_at timestamptz,
  UNIQUE (shop_id, id)
);
CREATE INDEX IF NOT EXISTS attendance_shifts_shop_idx ON attendance_shifts (shop_id);
CREATE UNIQUE INDEX IF NOT EXISTS attendance_shifts_default_uq ON attendance_shifts (shop_id) WHERE is_default AND archived_at IS NULL;

CREATE TABLE IF NOT EXISTS attendance_staff (
  shop_id uuid NOT NULL REFERENCES shops(id) ON DELETE RESTRICT,
  user_id uuid NOT NULL,
  shift_id uuid,
  manager_id uuid,
  updated_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (shop_id, user_id),
  CHECK (manager_id IS NULL OR manager_id <> user_id),
  FOREIGN KEY (shop_id, user_id) REFERENCES users (shop_id, id) ON DELETE RESTRICT,
  FOREIGN KEY (shop_id, manager_id) REFERENCES users (shop_id, id) ON DELETE RESTRICT,
  FOREIGN KEY (shop_id, shift_id) REFERENCES attendance_shifts (shop_id, id) ON DELETE RESTRICT
);
CREATE INDEX IF NOT EXISTS attendance_staff_shift_idx ON attendance_staff (shop_id, shift_id) WHERE shift_id IS NOT NULL;
CREATE INDEX IF NOT EXISTS attendance_staff_manager_idx ON attendance_staff (shop_id, manager_id) WHERE manager_id IS NOT NULL;

CREATE TABLE IF NOT EXISTS holidays (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  shop_id uuid NOT NULL REFERENCES shops(id) ON DELETE RESTRICT,
  day date NOT NULL,
  name text NOT NULL CHECK (length(name) BETWEEN 1 AND 80),
  created_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (shop_id, day)
);

CREATE TABLE IF NOT EXISTS leave_types (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  shop_id uuid NOT NULL REFERENCES shops(id) ON DELETE RESTRICT,
  name text NOT NULL CHECK (length(name) BETWEEN 1 AND 40),
  paid boolean NOT NULL DEFAULT true,
  yearly_days numeric(5,1) NOT NULL DEFAULT 0 CHECK (yearly_days BETWEEN 0 AND 366),  -- 0 = no limit
  color text NOT NULL DEFAULT 'green',
  created_at timestamptz NOT NULL DEFAULT now(),
  archived_at timestamptz,
  UNIQUE (shop_id, id)
);
CREATE INDEX IF NOT EXISTS leave_types_shop_idx ON leave_types (shop_id);

CREATE TABLE IF NOT EXISTS leave_requests (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  shop_id uuid NOT NULL REFERENCES shops(id) ON DELETE RESTRICT,
  user_id uuid NOT NULL,
  user_name text NOT NULL,
  leave_type_id uuid NOT NULL,
  from_day date NOT NULL,
  to_day date NOT NULL,
  half_day boolean NOT NULL DEFAULT false,
  days numeric(5,1) NOT NULL CHECK (days > 0),
  reason text NOT NULL DEFAULT '',
  status text NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'approved', 'rejected', 'cancelled')),
  decided_by uuid,
  decided_by_name text,
  decided_at timestamptz,
  decision_note text NOT NULL DEFAULT '',
  created_at timestamptz NOT NULL DEFAULT now(),
  CHECK (to_day >= from_day),
  CHECK (NOT half_day OR from_day = to_day),
  FOREIGN KEY (shop_id, user_id) REFERENCES users (shop_id, id) ON DELETE RESTRICT,
  FOREIGN KEY (shop_id, leave_type_id) REFERENCES leave_types (shop_id, id) ON DELETE RESTRICT,
  FOREIGN KEY (shop_id, decided_by) REFERENCES users (shop_id, id) ON DELETE RESTRICT
);
CREATE INDEX IF NOT EXISTS leave_requests_user_idx ON leave_requests (shop_id, user_id, from_day);
CREATE INDEX IF NOT EXISTS leave_requests_days_idx ON leave_requests (shop_id, from_day, to_day);
CREATE INDEX IF NOT EXISTS leave_requests_type_idx ON leave_requests (shop_id, leave_type_id);
CREATE INDEX IF NOT EXISTS leave_requests_decided_by_idx ON leave_requests (shop_id, decided_by) WHERE decided_by IS NOT NULL;

CREATE TABLE IF NOT EXISTS attendance_regularizations (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  shop_id uuid NOT NULL REFERENCES shops(id) ON DELETE RESTRICT,
  user_id uuid NOT NULL,
  user_name text NOT NULL,
  day date NOT NULL,
  in_time time,
  out_time time,
  reason text NOT NULL CHECK (length(reason) BETWEEN 3 AND 300),
  status text NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'approved', 'rejected', 'cancelled')),
  decided_by uuid,
  decided_by_name text,
  decided_at timestamptz,
  decision_note text NOT NULL DEFAULT '',
  created_at timestamptz NOT NULL DEFAULT now(),
  CHECK (in_time IS NOT NULL OR out_time IS NOT NULL),
  CHECK (in_time IS NULL OR out_time IS NULL OR out_time > in_time),
  FOREIGN KEY (shop_id, user_id) REFERENCES users (shop_id, id) ON DELETE RESTRICT,
  FOREIGN KEY (shop_id, decided_by) REFERENCES users (shop_id, id) ON DELETE RESTRICT
);
CREATE INDEX IF NOT EXISTS attendance_reg_user_idx ON attendance_regularizations (shop_id, user_id, day);
CREATE INDEX IF NOT EXISTS attendance_reg_status_idx ON attendance_regularizations (shop_id, status);
CREATE INDEX IF NOT EXISTS attendance_reg_decided_by_idx ON attendance_regularizations (shop_id, decided_by) WHERE decided_by IS NOT NULL;

DO $$
DECLARE t text;
BEGIN
  FOREACH t IN ARRAY ARRAY['attendance_shifts', 'attendance_staff', 'holidays', 'leave_types', 'leave_requests', 'attendance_regularizations'] LOOP
    EXECUTE format('ALTER TABLE %I ENABLE ROW LEVEL SECURITY', t);
    EXECUTE format('ALTER TABLE %I FORCE ROW LEVEL SECURITY', t);
    IF NOT EXISTS (SELECT 1 FROM pg_policies WHERE tablename = t AND policyname = 'tenant_isolation') THEN
      EXECUTE format($p$CREATE POLICY tenant_isolation ON %I
        USING (shop_id = nullif(current_setting('app.shop_id', true), '')::uuid)
        WITH CHECK (shop_id = nullif(current_setting('app.shop_id', true), '')::uuid)$p$, t);
    END IF;
    IF NOT EXISTS (SELECT 1 FROM pg_policies WHERE tablename = t AND policyname = 'backup_read') THEN
      EXECUTE format($p$CREATE POLICY backup_read ON %I FOR SELECT USING (current_setting('app.backup_read', true) = 'on')$p$, t);
    END IF;
    IF NOT EXISTS (SELECT 1 FROM pg_policies WHERE tablename = t AND policyname = 'platform_support') THEN
      EXECUTE format($p$CREATE POLICY platform_support ON %I
        USING (current_setting('app.platform', true) = 'on') WITH CHECK (current_setting('app.platform', true) = 'on')$p$, t);
    END IF;
  END LOOP;
END $$;
