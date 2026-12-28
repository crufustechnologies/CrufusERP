-- =====================================================================
-- CRUFUS ERP  ·  Step 2  ·  Form Builder and Student core
-- Modules 9 (enquiry, admission, students), 3 (import), 28 (SR/TC),
-- 27 (promotion), 5 (certificates)
-- =====================================================================

-- ---------- 1. Form builder (each school has its own copy, made on first use) ----------
CREATE TABLE form_section (
  id         bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  school_id  bigint NOT NULL REFERENCES school(id),
  form_code  text NOT NULL,                          -- admission
  section_key text NOT NULL,
  label_en   text NOT NULL,
  label_hi   text,
  class_ids  bigint[] NOT NULL DEFAULT '{}',         -- empty = all classes
  if_applicable boolean NOT NULL DEFAULT false,      -- required fields are checked only when something is filled in this section
  sort_order integer NOT NULL DEFAULT 0,
  is_active  boolean NOT NULL DEFAULT true,
  UNIQUE (school_id, form_code, section_key)
);
CREATE TABLE form_field (
  id          bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  school_id   bigint NOT NULL REFERENCES school(id),
  form_code   text NOT NULL,
  section_id  bigint NOT NULL REFERENCES form_section(id),
  field_key   text NOT NULL,                         -- never changes, data is stored under it
  label_en    text NOT NULL,
  label_hi    text,
  field_type  text NOT NULL CHECK (field_type IN ('text','textarea','number','date','yesno','select','multiselect','mobile','email','aadhaar','address','students','auto')),
  master_type text REFERENCES master_type(code),     -- list for select / multiselect
  parent_field text,                                 -- caste list depends on category
  formula     text,                                  -- for auto: age, sex_code, percentage, division
  formula_of  jsonb,                                 -- {"obtained":"..","max":".."}
  is_required boolean NOT NULL DEFAULT false,
  retype      boolean NOT NULL DEFAULT false,        -- screen asks to type it twice
  validation  jsonb NOT NULL DEFAULT '{}',           -- {min,max,min_length,max_length,pattern}
  show_if     jsonb,                                 -- {"field":"has_disability","equals":true}
  class_ids   bigint[] NOT NULL DEFAULT '{}',
  help_en     text,
  sort_order  integer NOT NULL DEFAULT 0,
  is_core     boolean NOT NULL DEFAULT false,        -- the software needs it: cannot be deleted or switched off
  is_active   boolean NOT NULL DEFAULT true,
  UNIQUE (school_id, form_code, field_key)
);
CREATE INDEX ix_field_master ON form_field(master_type) WHERE master_type IS NOT NULL;

-- ---------- 2. Number series (Student ID, SR, TC ...) ----------
CREATE TABLE number_series (
  school_id  bigint NOT NULL REFERENCES school(id),
  code       text NOT NULL,
  format     text NOT NULL,
  reset_yearly boolean NOT NULL,
  updated_by bigint REFERENCES app_user(id),
  updated_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (school_id, code)
);
CREATE TABLE number_counter (
  school_id  bigint NOT NULL REFERENCES school(id),
  code       text NOT NULL,
  period     text NOT NULL DEFAULT '',               -- session name when it restarts every year
  last_no    bigint NOT NULL DEFAULT 0,
  PRIMARY KEY (school_id, code, period)
);

-- ---------- 3. Students ----------
ALTER TABLE role ADD COLUMN system_kind text;        -- 'student' = role given to student logins (the school may rename it)
UPDATE role SET system_kind = 'student' WHERE lower(name) = 'student' AND NOT is_owner;
CREATE UNIQUE INDEX uq_role_kind ON role(school_id, system_kind) WHERE system_kind IS NOT NULL;

CREATE TABLE import_batch (
  id         bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  school_id  bigint NOT NULL REFERENCES school(id),
  session_id bigint NOT NULL REFERENCES academic_session(id),
  file_name  text,
  row_count  integer NOT NULL,
  created_by bigint REFERENCES app_user(id),
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE student (
  id             bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  school_id      bigint NOT NULL REFERENCES school(id),
  student_code   text NOT NULL,                      -- Student ID (auto)
  sr_no          text,                               -- given on verification
  name_en        text NOT NULL,
  name_hi        text,
  father_name    text,
  mother_name    text,
  dob            date,
  gender_id      bigint REFERENCES master_item(id),
  mobile         text,
  aadhaar        text,
  udise_pen      text,
  apaar          text,
  admission_date date,
  admission_session_id bigint NOT NULL REFERENCES academic_session(id),
  status_code    text NOT NULL DEFAULT 'pending' CHECK (status_code IN ('pending','active','suspended','left','passed_out','dropout','rejected')),
  status_reason  text,
  status_on      date,
  data           jsonb NOT NULL DEFAULT '{}',        -- all other form fields
  user_id        bigint REFERENCES app_user(id),     -- student login
  import_batch_id bigint REFERENCES import_batch(id),
  is_deleted     boolean NOT NULL DEFAULT false,
  created_by     bigint REFERENCES app_user(id),
  verified_by    bigint REFERENCES app_user(id),
  verified_at    timestamptz,
  created_at     timestamptz NOT NULL DEFAULT now(),
  updated_at     timestamptz NOT NULL DEFAULT now()
);
CREATE UNIQUE INDEX uq_student_code ON student(school_id, student_code);
CREATE UNIQUE INDEX uq_student_sr   ON student(school_id, sr_no) WHERE sr_no IS NOT NULL AND NOT is_deleted;
-- Nobody can be registered twice at the same time; a former student may come back
CREATE UNIQUE INDEX uq_student_aadhaar ON student(school_id, aadhaar)   WHERE aadhaar   IS NOT NULL AND NOT is_deleted AND status_code IN ('pending','active','suspended');
CREATE UNIQUE INDEX uq_student_pen     ON student(school_id, udise_pen) WHERE udise_pen IS NOT NULL AND NOT is_deleted AND status_code IN ('pending','active','suspended');
CREATE UNIQUE INDEX uq_student_apaar   ON student(school_id, apaar)     WHERE apaar     IS NOT NULL AND NOT is_deleted AND status_code IN ('pending','active','suspended');
CREATE UNIQUE INDEX uq_student_user    ON student(user_id) WHERE user_id IS NOT NULL;
CREATE INDEX ix_student_data ON student USING gin (data);
CREATE INDEX ix_student_name ON student(school_id, lower(name_en));
CREATE TRIGGER trg_student_upd BEFORE UPDATE ON student FOR EACH ROW EXECUTE FUNCTION set_updated_at();

CREATE TABLE promotion_batch (
  id              bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  school_id       bigint NOT NULL REFERENCES school(id),
  from_session_id bigint NOT NULL REFERENCES academic_session(id),
  to_session_id   bigint NOT NULL REFERENCES academic_session(id),
  class_id        bigint NOT NULL REFERENCES master_item(id),
  section_id      bigint REFERENCES master_item(id),
  counts          jsonb NOT NULL,
  created_by      bigint REFERENCES app_user(id),
  created_at      timestamptz NOT NULL DEFAULT now(),
  undone_by       bigint REFERENCES app_user(id),
  undone_at       timestamptz
);

-- One row per student per session: which class, section, roll no, subjects
CREATE TABLE student_enrollment (
  id               bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  school_id        bigint NOT NULL REFERENCES school(id),
  student_id       bigint NOT NULL REFERENCES student(id),
  session_id       bigint NOT NULL REFERENCES academic_session(id),
  class_id         bigint NOT NULL REFERENCES master_item(id),
  section_id       bigint REFERENCES master_item(id),
  stream_id        bigint REFERENCES master_item(id),
  roll_no          integer,
  subject_group_id bigint REFERENCES master_item(id),
  subject_ids      bigint[] NOT NULL DEFAULT '{}',
  is_new           boolean NOT NULL DEFAULT false,    -- NEW / OLD
  outcome          text CHECK (outcome IN ('promoted','detained','passed_out','left')), -- how this session ended
  promotion_batch_id bigint REFERENCES promotion_batch(id),  -- batch that created this row
  outcome_batch_id bigint REFERENCES promotion_batch(id),    -- batch that closed this row
  created_at       timestamptz NOT NULL DEFAULT now(),
  UNIQUE (student_id, session_id)
);
CREATE UNIQUE INDEX uq_enr_roll ON student_enrollment(session_id, class_id, COALESCE(section_id, 0), roll_no) WHERE roll_no IS NOT NULL;
CREATE INDEX ix_enr_class ON student_enrollment(school_id, session_id, class_id, section_id);

CREATE TABLE student_document (
  id         bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  school_id  bigint NOT NULL REFERENCES school(id),
  student_id bigint NOT NULL REFERENCES student(id),
  type_id    bigint NOT NULL REFERENCES master_item(id),
  title      text,
  file_path  text NOT NULL,
  file_name  text NOT NULL,
  mime       text NOT NULL,
  size_bytes integer NOT NULL,
  is_deleted boolean NOT NULL DEFAULT false,
  uploaded_by bigint REFERENCES app_user(id),
  uploaded_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX ix_doc_student ON student_document(student_id);

-- Old dues brought from the previous software / register. The fee module will read them.
CREATE TABLE student_opening_due (
  student_id bigint PRIMARY KEY REFERENCES student(id),
  school_id  bigint NOT NULL REFERENCES school(id),
  session_id bigint NOT NULL REFERENCES academic_session(id),
  amount     numeric(12,2) NOT NULL CHECK (amount >= 0),
  note       text,
  created_at timestamptz NOT NULL DEFAULT now()
);

-- Classes given to a teacher: makes the scope "assigned" work
CREATE TABLE user_class (
  id         bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  school_id  bigint NOT NULL REFERENCES school(id),
  session_id bigint NOT NULL REFERENCES academic_session(id),
  user_id    bigint NOT NULL REFERENCES app_user(id) ON DELETE CASCADE,
  class_id   bigint NOT NULL REFERENCES master_item(id),
  section_id bigint REFERENCES master_item(id)       -- NULL = all sections
);
CREATE UNIQUE INDEX uq_user_class ON user_class(session_id, user_id, class_id, COALESCE(section_id, 0));

-- ---------- 4. Enquiry ----------
CREATE TABLE enquiry (
  id           bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  school_id    bigint NOT NULL REFERENCES school(id),
  session_id   bigint NOT NULL REFERENCES academic_session(id),
  enquiry_no   text NOT NULL,
  student_name text NOT NULL,
  father_name  text,
  mobile       text NOT NULL,
  class_id     bigint REFERENCES master_item(id),
  source_id    bigint REFERENCES master_item(id),
  status_code  text NOT NULL DEFAULT 'new' CHECK (status_code IN ('new','follow_up','interested','converted','closed')),
  next_follow_up date,
  remarks      text,
  student_id   bigint REFERENCES student(id),
  created_by   bigint REFERENCES app_user(id),
  created_at   timestamptz NOT NULL DEFAULT now(),
  UNIQUE (school_id, enquiry_no)
);
CREATE TABLE enquiry_follow_up (
  id          bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  enquiry_id  bigint NOT NULL REFERENCES enquiry(id),
  note        text NOT NULL,
  status_code text NOT NULL,
  next_follow_up date,
  created_by  bigint REFERENCES app_user(id),
  created_at  timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX ix_followup ON enquiry_follow_up(enquiry_id);

-- ---------- 5. TC and certificates ----------
CREATE TABLE tc_record (
  id           bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  school_id    bigint NOT NULL REFERENCES school(id),
  session_id   bigint NOT NULL REFERENCES academic_session(id),
  student_id   bigint NOT NULL REFERENCES student(id),
  tc_no        text NOT NULL,
  issue_date   date NOT NULL,
  leaving_date date NOT NULL,
  reason_id    bigint REFERENCES master_item(id),
  conduct_id   bigint REFERENCES master_item(id),
  remarks      text,
  previous_status text NOT NULL,
  snapshot     jsonb NOT NULL,                       -- values as they were on the day; reprint never changes
  body_html    text NOT NULL,
  print_count  integer NOT NULL DEFAULT 0,
  issued_by    bigint REFERENCES app_user(id),
  created_at   timestamptz NOT NULL DEFAULT now(),
  cancelled_at timestamptz,
  cancelled_by bigint REFERENCES app_user(id),
  cancel_reason text,
  UNIQUE (school_id, tc_no)
);
CREATE UNIQUE INDEX uq_tc_live ON tc_record(student_id) WHERE cancelled_at IS NULL;

CREATE TABLE certificate_template (
  id         bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  school_id  bigint NOT NULL REFERENCES school(id),
  code       text NOT NULL,                          -- tc, character, study, ... or the school's own
  name_en    text NOT NULL,
  name_hi    text,
  body_html  text NOT NULL,
  is_active  boolean NOT NULL DEFAULT true,
  updated_by bigint REFERENCES app_user(id),
  updated_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (school_id, code)
);
CREATE TABLE certificate_issue (
  id             bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  school_id      bigint NOT NULL REFERENCES school(id),
  session_id     bigint NOT NULL REFERENCES academic_session(id),
  student_id     bigint NOT NULL REFERENCES student(id),
  template_code  text NOT NULL,
  name_en        text NOT NULL,
  certificate_no text NOT NULL,
  issue_date     date NOT NULL,
  snapshot       jsonb NOT NULL,
  body_html      text NOT NULL,
  print_count    integer NOT NULL DEFAULT 0,
  issued_by      bigint REFERENCES app_user(id),
  created_at     timestamptz NOT NULL DEFAULT now(),
  UNIQUE (school_id, certificate_no)
);
