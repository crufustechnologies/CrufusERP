-- What stays open for a student login when the student is not active any more: the school decides, for each status
CREATE TABLE student_status_rule (
  school_id   bigint NOT NULL REFERENCES school(id),
  status_code text NOT NULL CHECK (status_code IN ('pending','suspended','left','passed_out','dropout','rejected')),
  keep        text[] NOT NULL DEFAULT '{}',   -- module.action that stay open (only if the Student role has them)
  message     text,                            -- instruction shown on the student's page
  updated_by  bigint REFERENCES app_user(id),
  updated_at  timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (school_id, status_code)
);
-- Client's sheet: "Regulation (Open If Yes) Select Number of Subject". On a new database the seed file adds the list.
INSERT INTO master_item (type_code, code, name_en, name_hi, sort_order) SELECT 'regulation', x.c, x.e, x.h, x.n FROM (VALUES ('yes','Yes','हाँ',1),('no','No','नहीं',2)) x(c,e,h,n)
  WHERE EXISTS (SELECT 1 FROM master_type WHERE code = 'regulation') ON CONFLICT (type_code, code) WHERE organization_id IS NULL AND school_id IS NULL DO NOTHING;
UPDATE form_field f SET show_if = jsonb_build_object('field', 'regulation', 'equals', i.id) FROM master_item i
  WHERE i.type_code = 'regulation' AND i.code = 'yes' AND i.organization_id IS NULL AND i.school_id IS NULL AND f.field_key = 'regulation_subjects' AND f.show_if IS NULL;
