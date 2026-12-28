-- The admission form can be different for each class. The form itself (form_section / form_field) stays
-- the common form of the school; these rows keep only what is different in one class. NULL = same as common.
CREATE TABLE form_field_class (
  field_id    bigint NOT NULL REFERENCES form_field(id) ON DELETE CASCADE,
  class_id    bigint NOT NULL REFERENCES master_item(id),
  is_active   boolean, is_required boolean, label_en text, label_hi text, help_en text, sort_order integer,
  updated_by  bigint REFERENCES app_user(id), updated_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (field_id, class_id)
);
CREATE TABLE form_section_class (
  section_id  bigint NOT NULL REFERENCES form_section(id) ON DELETE CASCADE,
  class_id    bigint NOT NULL REFERENCES master_item(id),
  is_active   boolean, label_en text, label_hi text, sort_order integer,
  updated_by  bigint REFERENCES app_user(id), updated_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (section_id, class_id)
);
CREATE INDEX ix_ffc_class ON form_field_class(class_id);
CREATE INDEX ix_fsc_class ON form_section_class(class_id);
