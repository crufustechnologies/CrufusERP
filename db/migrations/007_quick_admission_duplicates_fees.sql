-- ---------- 1. Duplicate data: which fields are checked, and permission to go on ----------
ALTER TABLE form_field ADD COLUMN is_unique boolean NOT NULL DEFAULT false,   -- the same value in another student needs permission
                       ADD COLUMN is_quick  boolean NOT NULL DEFAULT false;   -- asked in the quick admission form
ALTER TABLE form_field_class ADD COLUMN is_quick boolean;
UPDATE form_field SET is_unique = true WHERE field_key IN ('aadhaar', 'udise_pen', 'apaar');
UPDATE form_field SET is_quick  = true WHERE field_key IN ('name_en', 'gender', 'father_name', 'mobile');

ALTER TABLE student ADD COLUMN admission_no text,                              -- given at once, also on the quick form
                    ADD COLUMN form_level text NOT NULL DEFAULT 'full' CHECK (form_level IN ('basic', 'full')),
                    ADD COLUMN duplicate_ok boolean NOT NULL DEFAULT false;    -- somebody with permission allowed the same number
CREATE UNIQUE INDEX uq_student_admission_no ON student(school_id, admission_no) WHERE admission_no IS NOT NULL;
DROP INDEX uq_student_aadhaar; DROP INDEX uq_student_pen; DROP INDEX uq_student_apaar;
CREATE UNIQUE INDEX uq_student_aadhaar ON student(school_id, aadhaar)   WHERE aadhaar   IS NOT NULL AND NOT is_deleted AND NOT duplicate_ok AND status_code IN ('pending','active','suspended');
CREATE UNIQUE INDEX uq_student_pen     ON student(school_id, udise_pen) WHERE udise_pen IS NOT NULL AND NOT is_deleted AND NOT duplicate_ok AND status_code IN ('pending','active','suspended');
CREATE UNIQUE INDEX uq_student_apaar   ON student(school_id, apaar)     WHERE apaar     IS NOT NULL AND NOT is_deleted AND NOT duplicate_ok AND status_code IN ('pending','active','suspended');

CREATE TABLE duplicate_request (
  id           bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  school_id    bigint NOT NULL REFERENCES school(id),
  session_id   bigint NOT NULL REFERENCES academic_session(id),
  kind         text NOT NULL CHECK (kind IN ('admission', 'student_edit', 'enquiry')),
  student_id   bigint REFERENCES student(id),        -- the student being corrected
  title        text NOT NULL,
  payload      jsonb,                                -- the form as it was filled; emptied after the decision
  matches      jsonb NOT NULL,
  reason       text NOT NULL,
  status       text NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'approved', 'rejected')),
  requested_by bigint NOT NULL REFERENCES app_user(id),
  requested_at timestamptz NOT NULL DEFAULT now(),
  decided_by   bigint REFERENCES app_user(id),
  decided_at   timestamptz,
  decision_note text,
  result_id    bigint
);
CREATE INDEX ix_dup_req ON duplicate_request(school_id, status, id DESC);

-- ---------- 2. Admission fee and receipts (the full fee module will use the same receipts) ----------
CREATE TABLE admission_fee (
  school_id   bigint NOT NULL REFERENCES school(id),
  session_id  bigint NOT NULL REFERENCES academic_session(id),
  class_id    bigint NOT NULL REFERENCES master_item(id),
  fee_head_id bigint NOT NULL REFERENCES master_item(id),
  amount      numeric(12,2) NOT NULL CHECK (amount > 0),
  PRIMARY KEY (session_id, class_id, fee_head_id)
);
CREATE TABLE fee_receipt (
  id           bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  school_id    bigint NOT NULL REFERENCES school(id),
  session_id   bigint NOT NULL REFERENCES academic_session(id),
  student_id   bigint NOT NULL REFERENCES student(id),
  receipt_no   text NOT NULL,
  receipt_date date NOT NULL,
  total        numeric(12,2) NOT NULL CHECK (total > 0),
  mode_id      bigint NOT NULL REFERENCES master_item(id),
  ref_no       text,
  remarks      text,
  request_key  uuid NOT NULL,                        -- the same button press can never make two receipts
  print_count  integer NOT NULL DEFAULT 0,
  collected_by bigint REFERENCES app_user(id),
  created_at   timestamptz NOT NULL DEFAULT now(),
  cancelled_at timestamptz,
  cancelled_by bigint REFERENCES app_user(id),
  cancel_reason text,
  UNIQUE (school_id, receipt_no), UNIQUE (school_id, request_key)
);
CREATE INDEX ix_receipt_student ON fee_receipt(student_id);
CREATE INDEX ix_receipt_date ON fee_receipt(school_id, receipt_date);
CREATE TABLE fee_receipt_line (
  receipt_id  bigint NOT NULL REFERENCES fee_receipt(id),
  fee_head_id bigint NOT NULL REFERENCES master_item(id),
  amount      numeric(12,2) NOT NULL CHECK (amount > 0),
  PRIMARY KEY (receipt_id, fee_head_id)
);
