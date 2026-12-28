-- =====================================================================
-- CRUFUS ERP  ·  Step 1  ·  Master Engine
-- One engine for every simple list. Three levels, like settings:
--   system (comes ready) -> client / group -> school
-- A lower level can rename, switch off, hide or re-order an item of the
-- level above without touching other schools (master_override).
-- =====================================================================
CREATE TABLE master_type (
  code            text PRIMARY KEY,
  group_code      text NOT NULL,                       -- student, address, academic, exam, fee, staff, other, custom
  name_en         text NOT NULL,
  name_hi         text,
  parent_type     text REFERENCES master_type(code),   -- item needs a parent of this type (district -> state)
  has_classes     boolean NOT NULL DEFAULT false,      -- item can be limited to some classes
  extra_fields    jsonb NOT NULL DEFAULT '[]',         -- [{key,label_en,label_hi,type: text|number|boolean|slots, options?}]
  organization_id bigint REFERENCES organization(id),  -- both NULL = system list
  school_id       bigint REFERENCES school(id),
  sort_order      integer NOT NULL DEFAULT 0,
  created_at      timestamptz NOT NULL DEFAULT now(),
  CHECK (num_nonnulls(organization_id, school_id) <= 1)
);

CREATE TABLE master_item (
  id              bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  type_code       text NOT NULL REFERENCES master_type(code),
  organization_id bigint REFERENCES organization(id),
  school_id       bigint REFERENCES school(id),
  code            text NOT NULL,
  name_en         text NOT NULL,
  name_hi         text,
  short_name      text,
  sort_order      integer NOT NULL DEFAULT 0,          -- sequence / print S.N.
  parent_id       bigint REFERENCES master_item(id),
  class_ids       bigint[] NOT NULL DEFAULT '{}',      -- empty = all classes
  extra           jsonb NOT NULL DEFAULT '{}',
  is_active       boolean NOT NULL DEFAULT true,       -- "Applicable"
  is_deleted      boolean NOT NULL DEFAULT false,
  is_locked       boolean NOT NULL DEFAULT false,      -- the software depends on it: rename yes, switch off / delete no
  created_by      bigint REFERENCES app_user(id),
  created_at      timestamptz NOT NULL DEFAULT now(),
  updated_at      timestamptz NOT NULL DEFAULT now(),
  CHECK (num_nonnulls(organization_id, school_id) <= 1)
);
CREATE UNIQUE INDEX uq_mitem_system ON master_item(type_code, code) WHERE organization_id IS NULL AND school_id IS NULL;
CREATE UNIQUE INDEX uq_mitem_org    ON master_item(organization_id, type_code, code) WHERE organization_id IS NOT NULL AND NOT is_deleted;
CREATE UNIQUE INDEX uq_mitem_school ON master_item(school_id, type_code, code) WHERE school_id IS NOT NULL AND NOT is_deleted;
CREATE INDEX ix_mitem_type   ON master_item(type_code);
CREATE INDEX ix_mitem_parent ON master_item(parent_id);
CREATE TRIGGER trg_mitem_upd BEFORE UPDATE ON master_item FOR EACH ROW EXECUTE FUNCTION set_updated_at();

-- NULL = same as the level above.  '' / 0 / {} = cleared here.
CREATE TABLE master_override (
  id              bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  item_id         bigint NOT NULL REFERENCES master_item(id),
  organization_id bigint REFERENCES organization(id),
  school_id       bigint REFERENCES school(id),
  name_en text, name_hi text, short_name text, sort_order integer, parent_id bigint, class_ids bigint[], extra jsonb,
  is_active boolean, is_deleted boolean,
  updated_by      bigint REFERENCES app_user(id),
  updated_at      timestamptz NOT NULL DEFAULT now(),
  CHECK (num_nonnulls(organization_id, school_id) = 1)
);
CREATE UNIQUE INDEX uq_mover_org    ON master_override(item_id, organization_id) WHERE organization_id IS NOT NULL;
CREATE UNIQUE INDEX uq_mover_school ON master_override(item_id, school_id) WHERE school_id IS NOT NULL;

-- One default per list and level. item_id NULL = no default here.
CREATE TABLE master_default (
  type_code       text NOT NULL REFERENCES master_type(code),
  organization_id bigint REFERENCES organization(id),
  school_id       bigint REFERENCES school(id),
  item_id         bigint REFERENCES master_item(id),
  CHECK (num_nonnulls(organization_id, school_id) <= 1)
);
CREATE UNIQUE INDEX uq_mdef_system ON master_default(type_code) WHERE organization_id IS NULL AND school_id IS NULL;
CREATE UNIQUE INDEX uq_mdef_org    ON master_default(type_code, organization_id) WHERE organization_id IS NOT NULL;
CREATE UNIQUE INDEX uq_mdef_school ON master_default(type_code, school_id) WHERE school_id IS NOT NULL;

-- The list as one school (or, with p_school NULL, the client) sees it
CREATE FUNCTION effective_master(p_org bigint, p_school bigint, p_type text DEFAULT NULL, p_ids bigint[] DEFAULT NULL)
RETURNS TABLE (id bigint, type_code text, code text, name_en text, name_hi text, short_name text, sort_order integer, parent_id bigint,
               class_ids bigint[], extra jsonb, is_active boolean, is_default boolean, is_deleted boolean, is_locked boolean, level text, is_changed boolean) AS $$
  SELECT i.id, i.type_code, i.code,
    COALESCE(so.name_en, oo.name_en, i.name_en), NULLIF(COALESCE(so.name_hi, oo.name_hi, i.name_hi), ''), NULLIF(COALESCE(so.short_name, oo.short_name, i.short_name), ''),
    COALESCE(so.sort_order, oo.sort_order, i.sort_order), NULLIF(COALESCE(so.parent_id, oo.parent_id, i.parent_id), 0),
    COALESCE(so.class_ids, oo.class_ids, i.class_ids), i.extra || COALESCE(oo.extra, '{}') || COALESCE(so.extra, '{}'),
    COALESCE(so.is_active, oo.is_active, i.is_active),
    COALESCE(i.id = CASE WHEN ds.type_code IS NOT NULL THEN ds.item_id WHEN dorg.type_code IS NOT NULL THEN dorg.item_id ELSE d.item_id END, false),
    i.is_deleted OR COALESCE(so.is_deleted, oo.is_deleted, false), i.is_locked,
    CASE WHEN i.school_id IS NOT NULL THEN 'school' WHEN i.organization_id IS NOT NULL THEN 'global' ELSE 'system' END,
    CASE WHEN p_school IS NULL THEN oo.id IS NOT NULL ELSE so.id IS NOT NULL END
  FROM master_item i
  LEFT JOIN master_override oo ON oo.item_id = i.id AND oo.organization_id = p_org
  LEFT JOIN master_override so ON so.item_id = i.id AND so.school_id = p_school
  LEFT JOIN master_default ds   ON ds.type_code = i.type_code AND ds.school_id = p_school
  LEFT JOIN master_default dorg ON dorg.type_code = i.type_code AND dorg.organization_id = p_org
  LEFT JOIN master_default d    ON d.type_code = i.type_code AND d.school_id IS NULL AND d.organization_id IS NULL
  WHERE (p_type IS NULL OR i.type_code = p_type) AND (p_ids IS NULL OR i.id = ANY(p_ids))
    AND ((i.organization_id IS NULL AND i.school_id IS NULL) OR i.organization_id = p_org OR i.school_id = p_school)
$$ LANGUAGE sql STABLE;
