-- HR (add-on "HR & people"), on top of staff attendance, shifts, holidays and leave (042, 052, 054).
--   * Employee profiles for the shop's users: code, designation, department, joining date, contact details; every
--     change of designation, department or manager is kept as career history.
--   * Delegation: a manager hands their approvals to someone else for a period (holidays, travel).
--   * Time tracker: projects, jobs, time logs (typed in or by a running timer) and weekly timesheets that a manager
--     approves. A submitted week is locked.
--   * Onboarding (candidates with a checklist) and exits (with a checklist).
--   * Performance: objectives with measurable key results, and reviews.
--   * Tasks, announcements and praise, HR files, HR letters from templates, travel and expense claims, pay history.
-- Like the rest of the shop's data: row-level security per shop, nothing removed by a cascade.

CREATE TABLE IF NOT EXISTS hr_departments (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  shop_id uuid NOT NULL REFERENCES shops(id) ON DELETE RESTRICT,
  name text NOT NULL CHECK (length(name) BETWEEN 1 AND 60),
  head_id uuid,
  created_at timestamptz NOT NULL DEFAULT now(),
  archived_at timestamptz,
  UNIQUE (shop_id, id),
  FOREIGN KEY (shop_id, head_id) REFERENCES users (shop_id, id) ON DELETE RESTRICT
);
CREATE UNIQUE INDEX IF NOT EXISTS hr_departments_name_uq ON hr_departments (shop_id, lower(name)) WHERE archived_at IS NULL;

CREATE TABLE IF NOT EXISTS hr_profiles (
  shop_id uuid NOT NULL REFERENCES shops(id) ON DELETE RESTRICT,
  user_id uuid NOT NULL,
  code text NOT NULL CHECK (length(code) BETWEEN 1 AND 20),
  designation text NOT NULL DEFAULT '' CHECK (length(designation) <= 80),
  department_id uuid,
  joined_on date,
  dob date,
  phone text NOT NULL DEFAULT '' CHECK (length(phone) <= 20),
  personal_email text NOT NULL DEFAULT '' CHECK (length(personal_email) <= 120),
  address text NOT NULL DEFAULT '' CHECK (length(address) <= 400),
  emergency_name text NOT NULL DEFAULT '' CHECK (length(emergency_name) <= 80),
  emergency_phone text NOT NULL DEFAULT '' CHECK (length(emergency_phone) <= 20),
  status text NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'exited')),
  updated_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (shop_id, user_id),
  UNIQUE (shop_id, code),
  FOREIGN KEY (shop_id, user_id) REFERENCES users (shop_id, id) ON DELETE RESTRICT,
  FOREIGN KEY (shop_id, department_id) REFERENCES hr_departments (shop_id, id) ON DELETE RESTRICT
);
CREATE INDEX IF NOT EXISTS hr_profiles_department_idx ON hr_profiles (shop_id, department_id) WHERE department_id IS NOT NULL;

CREATE TABLE IF NOT EXISTS hr_career_history (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  shop_id uuid NOT NULL REFERENCES shops(id) ON DELETE RESTRICT,
  user_id uuid NOT NULL,
  field text NOT NULL CHECK (field IN ('designation', 'department', 'manager', 'joined', 'exited')),
  old_value text NOT NULL DEFAULT '',
  new_value text NOT NULL DEFAULT '',
  changed_by_name text NOT NULL DEFAULT '',
  at timestamptz NOT NULL DEFAULT now(),
  FOREIGN KEY (shop_id, user_id) REFERENCES users (shop_id, id) ON DELETE RESTRICT
);
CREATE INDEX IF NOT EXISTS hr_career_history_user_idx ON hr_career_history (shop_id, user_id, at DESC);

CREATE TABLE IF NOT EXISTS hr_delegations (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  shop_id uuid NOT NULL REFERENCES shops(id) ON DELETE RESTRICT,
  from_user_id uuid NOT NULL,
  to_user_id uuid NOT NULL,
  starts_on date NOT NULL,
  ends_on date NOT NULL,
  note text NOT NULL DEFAULT '' CHECK (length(note) <= 200),
  created_at timestamptz NOT NULL DEFAULT now(),
  removed_at timestamptz,
  CHECK (ends_on >= starts_on),
  CHECK (from_user_id <> to_user_id),
  FOREIGN KEY (shop_id, from_user_id) REFERENCES users (shop_id, id) ON DELETE RESTRICT,
  FOREIGN KEY (shop_id, to_user_id) REFERENCES users (shop_id, id) ON DELETE RESTRICT
);
CREATE INDEX IF NOT EXISTS hr_delegations_to_idx ON hr_delegations (shop_id, to_user_id) WHERE removed_at IS NULL;

/* ---------- Time tracker ---------- */

CREATE TABLE IF NOT EXISTS hr_projects (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  shop_id uuid NOT NULL REFERENCES shops(id) ON DELETE RESTRICT,
  name text NOT NULL CHECK (length(name) BETWEEN 1 AND 80),
  client text NOT NULL DEFAULT '' CHECK (length(client) <= 80),
  status text NOT NULL DEFAULT 'open' CHECK (status IN ('open', 'closed')),
  created_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (shop_id, id)
);

CREATE TABLE IF NOT EXISTS hr_jobs (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  shop_id uuid NOT NULL REFERENCES shops(id) ON DELETE RESTRICT,
  project_id uuid NOT NULL,
  name text NOT NULL CHECK (length(name) BETWEEN 1 AND 80),
  assignee_id uuid,
  planned_minutes integer NOT NULL DEFAULT 0 CHECK (planned_minutes BETWEEN 0 AND 600000),
  starts_on date,
  due_on date,
  status text NOT NULL DEFAULT 'open' CHECK (status IN ('open', 'done')),
  created_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (shop_id, id),
  CHECK (due_on IS NULL OR starts_on IS NULL OR due_on >= starts_on),
  FOREIGN KEY (shop_id, project_id) REFERENCES hr_projects (shop_id, id) ON DELETE RESTRICT,
  FOREIGN KEY (shop_id, assignee_id) REFERENCES users (shop_id, id) ON DELETE RESTRICT
);
CREATE INDEX IF NOT EXISTS hr_jobs_project_idx ON hr_jobs (shop_id, project_id);

CREATE TABLE IF NOT EXISTS hr_timesheets (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  shop_id uuid NOT NULL REFERENCES shops(id) ON DELETE RESTRICT,
  user_id uuid NOT NULL,
  user_name text NOT NULL,
  week_start date NOT NULL,              -- a Monday
  minutes integer NOT NULL CHECK (minutes > 0),
  status text NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'approved', 'rejected')),
  decided_by uuid,
  decided_by_name text,
  decided_at timestamptz,
  decision_note text NOT NULL DEFAULT '',
  created_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (shop_id, id),
  CHECK (extract(isodow FROM week_start) = 1),
  FOREIGN KEY (shop_id, user_id) REFERENCES users (shop_id, id) ON DELETE RESTRICT
);
-- One live timesheet per person and week; a rejected one can be sent again.
CREATE UNIQUE INDEX IF NOT EXISTS hr_timesheets_week_uq ON hr_timesheets (shop_id, user_id, week_start) WHERE status <> 'rejected';
CREATE INDEX IF NOT EXISTS hr_timesheets_status_idx ON hr_timesheets (shop_id, status);

CREATE TABLE IF NOT EXISTS hr_time_logs (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  shop_id uuid NOT NULL REFERENCES shops(id) ON DELETE RESTRICT,
  user_id uuid NOT NULL,
  user_name text NOT NULL,
  job_id uuid NOT NULL,
  day date NOT NULL,
  minutes integer NOT NULL DEFAULT 0 CHECK (minutes BETWEEN 0 AND 1440),
  note text NOT NULL DEFAULT '' CHECK (length(note) <= 300),
  timer_started_at timestamptz,          -- set while a timer runs
  timesheet_id uuid,
  created_at timestamptz NOT NULL DEFAULT now(),
  FOREIGN KEY (shop_id, user_id) REFERENCES users (shop_id, id) ON DELETE RESTRICT,
  FOREIGN KEY (shop_id, job_id) REFERENCES hr_jobs (shop_id, id) ON DELETE RESTRICT,
  FOREIGN KEY (shop_id, timesheet_id) REFERENCES hr_timesheets (shop_id, id) ON DELETE RESTRICT
);
CREATE INDEX IF NOT EXISTS hr_time_logs_user_day_idx ON hr_time_logs (shop_id, user_id, day);
CREATE INDEX IF NOT EXISTS hr_time_logs_job_idx ON hr_time_logs (shop_id, job_id);
CREATE UNIQUE INDEX IF NOT EXISTS hr_time_logs_one_timer ON hr_time_logs (shop_id, user_id) WHERE timer_started_at IS NOT NULL;

/* ---------- Onboarding and exits ---------- */

CREATE TABLE IF NOT EXISTS hr_candidates (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  shop_id uuid NOT NULL REFERENCES shops(id) ON DELETE RESTRICT,
  name text NOT NULL CHECK (length(name) BETWEEN 1 AND 80),
  email text NOT NULL DEFAULT '' CHECK (length(email) <= 120),
  phone text NOT NULL DEFAULT '' CHECK (length(phone) <= 20),
  designation text NOT NULL DEFAULT '' CHECK (length(designation) <= 80),
  department_id uuid,
  joins_on date,
  status text NOT NULL DEFAULT 'offered' CHECK (status IN ('offered', 'joined', 'dropped')),
  checklist jsonb NOT NULL DEFAULT '[]',
  user_id uuid,
  created_at timestamptz NOT NULL DEFAULT now(),
  FOREIGN KEY (shop_id, department_id) REFERENCES hr_departments (shop_id, id) ON DELETE RESTRICT,
  FOREIGN KEY (shop_id, user_id) REFERENCES users (shop_id, id) ON DELETE RESTRICT
);

CREATE TABLE IF NOT EXISTS hr_exits (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  shop_id uuid NOT NULL REFERENCES shops(id) ON DELETE RESTRICT,
  user_id uuid NOT NULL,
  user_name text NOT NULL,
  last_day date NOT NULL,
  reason text NOT NULL DEFAULT '' CHECK (length(reason) <= 300),
  checklist jsonb NOT NULL DEFAULT '[]',
  status text NOT NULL DEFAULT 'in_progress' CHECK (status IN ('in_progress', 'done', 'cancelled')),
  created_at timestamptz NOT NULL DEFAULT now(),
  FOREIGN KEY (shop_id, user_id) REFERENCES users (shop_id, id) ON DELETE RESTRICT
);
CREATE UNIQUE INDEX IF NOT EXISTS hr_exits_open_uq ON hr_exits (shop_id, user_id) WHERE status = 'in_progress';

/* ---------- Performance ---------- */

CREATE TABLE IF NOT EXISTS hr_objectives (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  shop_id uuid NOT NULL REFERENCES shops(id) ON DELETE RESTRICT,
  owner_id uuid NOT NULL,
  owner_name text NOT NULL,
  title text NOT NULL CHECK (length(title) BETWEEN 1 AND 160),
  quarter text NOT NULL CHECK (quarter ~ '^\d{4}-Q[1-4]$'),
  created_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (shop_id, id),
  FOREIGN KEY (shop_id, owner_id) REFERENCES users (shop_id, id) ON DELETE RESTRICT
);

CREATE TABLE IF NOT EXISTS hr_key_results (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  shop_id uuid NOT NULL REFERENCES shops(id) ON DELETE RESTRICT,
  objective_id uuid NOT NULL,
  title text NOT NULL CHECK (length(title) BETWEEN 1 AND 160),
  target numeric(14,2) NOT NULL CHECK (target > 0),
  current numeric(14,2) NOT NULL DEFAULT 0 CHECK (current >= 0),
  unit text NOT NULL DEFAULT '' CHECK (length(unit) <= 20),
  created_at timestamptz NOT NULL DEFAULT now(),
  FOREIGN KEY (shop_id, objective_id) REFERENCES hr_objectives (shop_id, id) ON DELETE RESTRICT
);

CREATE TABLE IF NOT EXISTS hr_reviews (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  shop_id uuid NOT NULL REFERENCES shops(id) ON DELETE RESTRICT,
  user_id uuid NOT NULL,
  reviewer_id uuid NOT NULL,
  reviewer_name text NOT NULL,
  period text NOT NULL CHECK (length(period) BETWEEN 1 AND 40),
  rating smallint NOT NULL CHECK (rating BETWEEN 1 AND 5),
  strengths text NOT NULL DEFAULT '' CHECK (length(strengths) <= 2000),
  improve text NOT NULL DEFAULT '' CHECK (length(improve) <= 2000),
  created_at timestamptz NOT NULL DEFAULT now(),
  CHECK (user_id <> reviewer_id),
  FOREIGN KEY (shop_id, user_id) REFERENCES users (shop_id, id) ON DELETE RESTRICT,
  FOREIGN KEY (shop_id, reviewer_id) REFERENCES users (shop_id, id) ON DELETE RESTRICT
);

/* ---------- Tasks, engagement, files, letters, requests, pay ---------- */

CREATE TABLE IF NOT EXISTS hr_tasks (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  shop_id uuid NOT NULL REFERENCES shops(id) ON DELETE RESTRICT,
  title text NOT NULL CHECK (length(title) BETWEEN 1 AND 160),
  details text NOT NULL DEFAULT '' CHECK (length(details) <= 1000),
  assignee_id uuid NOT NULL,
  assignee_name text NOT NULL,
  created_by uuid NOT NULL,
  created_by_name text NOT NULL,
  due_on date,
  done_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now(),
  FOREIGN KEY (shop_id, assignee_id) REFERENCES users (shop_id, id) ON DELETE RESTRICT
);
CREATE INDEX IF NOT EXISTS hr_tasks_assignee_idx ON hr_tasks (shop_id, assignee_id) WHERE done_at IS NULL;

CREATE TABLE IF NOT EXISTS hr_posts (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  shop_id uuid NOT NULL REFERENCES shops(id) ON DELETE RESTRICT,
  kind text NOT NULL CHECK (kind IN ('announcement', 'praise')),
  author_id uuid NOT NULL,
  author_name text NOT NULL,
  about_id uuid,
  about_name text,
  body text NOT NULL CHECK (length(body) BETWEEN 1 AND 1000),
  created_at timestamptz NOT NULL DEFAULT now(),
  CHECK (kind = 'announcement' OR about_id IS NOT NULL),
  FOREIGN KEY (shop_id, author_id) REFERENCES users (shop_id, id) ON DELETE RESTRICT,
  FOREIGN KEY (shop_id, about_id) REFERENCES users (shop_id, id) ON DELETE RESTRICT
);
CREATE INDEX IF NOT EXISTS hr_posts_shop_idx ON hr_posts (shop_id, created_at DESC);

-- HR documents: company-wide (user_id null, everyone can read) or one person's (that person and HR only).
CREATE TABLE IF NOT EXISTS hr_files (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  shop_id uuid NOT NULL REFERENCES shops(id) ON DELETE RESTRICT,
  user_id uuid,
  name text NOT NULL CHECK (length(name) BETWEEN 1 AND 160),
  mime text NOT NULL,
  size integer NOT NULL CHECK (size BETWEEN 1 AND 5242880),
  data bytea NOT NULL,
  uploaded_by_name text NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  removed_at timestamptz,
  FOREIGN KEY (shop_id, user_id) REFERENCES users (shop_id, id) ON DELETE RESTRICT
);
CREATE INDEX IF NOT EXISTS hr_files_user_idx ON hr_files (shop_id, user_id) WHERE removed_at IS NULL;

CREATE TABLE IF NOT EXISTS hr_letter_templates (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  shop_id uuid NOT NULL REFERENCES shops(id) ON DELETE RESTRICT,
  name text NOT NULL CHECK (length(name) BETWEEN 1 AND 80),
  body text NOT NULL CHECK (length(body) BETWEEN 1 AND 10000),
  created_at timestamptz NOT NULL DEFAULT now(),
  archived_at timestamptz
);

CREATE TABLE IF NOT EXISTS hr_letters (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  shop_id uuid NOT NULL REFERENCES shops(id) ON DELETE RESTRICT,
  user_id uuid NOT NULL,
  user_name text NOT NULL,
  title text NOT NULL,
  body text NOT NULL,
  issued_by_name text NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  FOREIGN KEY (shop_id, user_id) REFERENCES users (shop_id, id) ON DELETE RESTRICT
);
CREATE INDEX IF NOT EXISTS hr_letters_user_idx ON hr_letters (shop_id, user_id);

CREATE TABLE IF NOT EXISTS hr_requests (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  shop_id uuid NOT NULL REFERENCES shops(id) ON DELETE RESTRICT,
  kind text NOT NULL CHECK (kind IN ('travel', 'claim')),
  user_id uuid NOT NULL,
  user_name text NOT NULL,
  title text NOT NULL CHECK (length(title) BETWEEN 1 AND 120),
  details jsonb NOT NULL DEFAULT '{}',
  amount numeric(12,2) CHECK (amount IS NULL OR amount >= 0),
  status text NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'approved', 'rejected', 'cancelled')),
  decided_by uuid,
  decided_by_name text,
  decided_at timestamptz,
  decision_note text NOT NULL DEFAULT '',
  created_at timestamptz NOT NULL DEFAULT now(),
  FOREIGN KEY (shop_id, user_id) REFERENCES users (shop_id, id) ON DELETE RESTRICT
);
CREATE INDEX IF NOT EXISTS hr_requests_status_idx ON hr_requests (shop_id, status);

-- Pay history: one row per change, the latest by effective date is current. Only HR sees others' pay.
CREATE TABLE IF NOT EXISTS hr_compensation (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  shop_id uuid NOT NULL REFERENCES shops(id) ON DELETE RESTRICT,
  user_id uuid NOT NULL,
  effective_on date NOT NULL,
  monthly_ctc numeric(12,2) NOT NULL CHECK (monthly_ctc >= 0),
  note text NOT NULL DEFAULT '' CHECK (length(note) <= 200),
  created_by_name text NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  FOREIGN KEY (shop_id, user_id) REFERENCES users (shop_id, id) ON DELETE RESTRICT
);
CREATE INDEX IF NOT EXISTS hr_compensation_user_idx ON hr_compensation (shop_id, user_id, effective_on DESC);

DO $$
DECLARE t text;
BEGIN
  FOREACH t IN ARRAY ARRAY['hr_departments', 'hr_profiles', 'hr_career_history', 'hr_delegations', 'hr_projects', 'hr_jobs',
    'hr_timesheets', 'hr_time_logs', 'hr_candidates', 'hr_exits', 'hr_objectives', 'hr_key_results', 'hr_reviews', 'hr_tasks',
    'hr_posts', 'hr_files', 'hr_letter_templates', 'hr_letters', 'hr_requests', 'hr_compensation'] LOOP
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
