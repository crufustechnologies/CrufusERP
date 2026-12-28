-- =====================================================================
-- CRUFUS ERP  ·  Step 0  ·  Foundation
-- School / Branch, Academic Session, Users, Roles, Permissions,
-- Activity Log, General Settings
--
-- Rule: everything the school decides (roles, who gets what permission,
-- users, settings, sessions) is DATA, never code. Only the catalogue of
-- modules/actions is defined by developers, because code checks it.
-- =====================================================================

-- ---------- helpers ----------
CREATE OR REPLACE FUNCTION set_updated_at() RETURNS trigger AS $$
BEGIN NEW.updated_at := now(); RETURN NEW; END $$ LANGUAGE plpgsql;

-- ---------- 1. Organisation (trust / society) & School ----------
CREATE TABLE organization (
  id            bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  name          text NOT NULL,
  name_hi       text,
  reg_no        text,
  address       text,
  phone         text,
  email         text,
  is_active     boolean NOT NULL DEFAULT true,
  created_at    timestamptz NOT NULL DEFAULT now(),
  updated_at    timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE school (
  id              bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  organization_id bigint REFERENCES organization(id),
  code            text NOT NULL UNIQUE,          -- short code used at login, e.g. KBV
  name            text NOT NULL,
  name_hi         text,
  school_type     text NOT NULL DEFAULT 'school', -- school / college / coaching
  board           text,                           -- UP Board, CBSE ...
  udise_code      text,
  affiliation_no  text,
  address         text,
  city            text,
  district        text,
  state           text DEFAULT 'Uttar Pradesh',
  pincode         text,
  phone           text,
  email           text,
  website         text,
  principal_name  text,
  logo_path       text,
  established_on  date,
  is_active       boolean NOT NULL DEFAULT true,
  perm_version    integer NOT NULL DEFAULT 1,     -- bumped on any role/permission change (cache key)
  created_at      timestamptz NOT NULL DEFAULT now(),
  updated_at      timestamptz NOT NULL DEFAULT now()
);
CREATE TRIGGER trg_school_upd BEFORE UPDATE ON school FOR EACH ROW EXECUTE FUNCTION set_updated_at();

-- ---------- 2. Academic session ----------
CREATE TABLE academic_session (
  id          bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  school_id   bigint NOT NULL REFERENCES school(id),
  name        text NOT NULL,                 -- 2026-27
  start_date  date NOT NULL,
  end_date    date NOT NULL,
  is_current  boolean NOT NULL DEFAULT false,
  status      text NOT NULL DEFAULT 'open' CHECK (status IN ('open','locked')), -- locked = read only
  created_at  timestamptz NOT NULL DEFAULT now(),
  updated_at  timestamptz NOT NULL DEFAULT now(),
  CHECK (end_date > start_date),
  UNIQUE (school_id, name)
);
CREATE UNIQUE INDEX uq_one_current_session ON academic_session(school_id) WHERE is_current;
CREATE TRIGGER trg_session_upd BEFORE UPDATE ON academic_session FOR EACH ROW EXECUTE FUNCTION set_updated_at();

-- ---------- 3. Permission catalogue (system, read-only for schools) ----------
CREATE TABLE app_module (
  code        text PRIMARY KEY,               -- e.g. 'students'
  module_no   integer,                        -- number in the agreement list (1..36)
  parent_code text REFERENCES app_module(code),
  name_en     text NOT NULL,
  name_hi     text,
  sort_order  integer NOT NULL DEFAULT 0,
  is_active   boolean NOT NULL DEFAULT true    -- module switched on for the product
);

CREATE TABLE app_action (
  code        text PRIMARY KEY,               -- view, add, edit, delete, print, export, import, approve ...
  name_en     text NOT NULL,
  name_hi     text,
  sort_order  integer NOT NULL DEFAULT 0
);

CREATE TABLE permission (
  id          bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  module_code text NOT NULL REFERENCES app_module(code),
  action_code text NOT NULL REFERENCES app_action(code),
  supports_scope boolean NOT NULL DEFAULT false, -- can be limited to own / assigned records
  UNIQUE (module_code, action_code)
);

-- Which modules this school has switched on (school can hide modules it does not use)
CREATE TABLE school_module (
  school_id   bigint NOT NULL REFERENCES school(id),
  module_code text   NOT NULL REFERENCES app_module(code),
  is_enabled  boolean NOT NULL DEFAULT true,
  PRIMARY KEY (school_id, module_code)
);

-- ---------- 4. Roles (created & controlled by the school) ----------
CREATE TABLE role (
  id          bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  school_id   bigint NOT NULL REFERENCES school(id),
  name        text NOT NULL,
  name_hi     text,
  description text,
  is_owner    boolean NOT NULL DEFAULT false, -- "School Admin": always has every permission, cannot be deleted or edited
  is_active   boolean NOT NULL DEFAULT true,
  sort_order  integer NOT NULL DEFAULT 0,
  created_by  bigint,
  created_at  timestamptz NOT NULL DEFAULT now(),
  updated_at  timestamptz NOT NULL DEFAULT now()
);
CREATE UNIQUE INDEX uq_role_name ON role(school_id, lower(name));
CREATE UNIQUE INDEX uq_one_owner_role ON role(school_id) WHERE is_owner;
CREATE TRIGGER trg_role_upd BEFORE UPDATE ON role FOR EACH ROW EXECUTE FUNCTION set_updated_at();

CREATE TABLE role_permission (
  role_id       bigint NOT NULL REFERENCES role(id) ON DELETE CASCADE,
  permission_id bigint NOT NULL REFERENCES permission(id),
  scope         text   NOT NULL DEFAULT 'all' CHECK (scope IN ('all','assigned','own')),
  PRIMARY KEY (role_id, permission_id)
);

-- ---------- 5. Users ----------
CREATE TABLE app_user (
  id                   bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  username             text NOT NULL,
  full_name            text NOT NULL,
  mobile               text,
  email                text,
  password_hash        text NOT NULL,
  user_type            text NOT NULL DEFAULT 'staff' CHECK (user_type IN ('platform','staff','student','parent')),
  is_platform_admin    boolean NOT NULL DEFAULT false,  -- CRUFUS support team only
  status               text NOT NULL DEFAULT 'active' CHECK (status IN ('active','blocked')),
  must_change_password boolean NOT NULL DEFAULT true,
  failed_attempts      integer NOT NULL DEFAULT 0,
  locked_until         timestamptz,
  last_login_at        timestamptz,
  password_changed_at  timestamptz,
  tokens_valid_after   timestamptz,            -- every access token issued before this is refused (logout all / reset / block)
  created_by           bigint,
  created_at           timestamptz NOT NULL DEFAULT now(),
  updated_at           timestamptz NOT NULL DEFAULT now()
);
CREATE UNIQUE INDEX uq_user_username ON app_user(lower(username));
CREATE UNIQUE INDEX uq_user_mobile   ON app_user(mobile) WHERE mobile IS NOT NULL AND user_type IN ('staff','platform');
CREATE TRIGGER trg_user_upd BEFORE UPDATE ON app_user FOR EACH ROW EXECUTE FUNCTION set_updated_at();

-- A user can work in one or more schools
CREATE TABLE user_school (
  user_id    bigint NOT NULL REFERENCES app_user(id) ON DELETE CASCADE,
  school_id  bigint NOT NULL REFERENCES school(id),
  is_active  boolean NOT NULL DEFAULT true,
  is_default boolean NOT NULL DEFAULT false,
  PRIMARY KEY (user_id, school_id)
);

-- Roles of a user inside one school (more than one role allowed)
CREATE TABLE user_role (
  user_id   bigint NOT NULL REFERENCES app_user(id) ON DELETE CASCADE,
  school_id bigint NOT NULL REFERENCES school(id),
  role_id   bigint NOT NULL REFERENCES role(id) ON DELETE CASCADE,
  PRIMARY KEY (user_id, school_id, role_id)
);

-- Extra allow / deny for one person, on top of the roles
CREATE TABLE user_permission_override (
  user_id       bigint NOT NULL REFERENCES app_user(id) ON DELETE CASCADE,
  school_id     bigint NOT NULL REFERENCES school(id),
  permission_id bigint NOT NULL REFERENCES permission(id),
  effect        text   NOT NULL CHECK (effect IN ('allow','deny')),
  scope         text   NOT NULL DEFAULT 'all' CHECK (scope IN ('all','assigned','own')),
  PRIMARY KEY (user_id, school_id, permission_id)
);

-- Refresh tokens (one row per device login)
CREATE TABLE user_login_session (
  id          bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  user_id     bigint NOT NULL REFERENCES app_user(id) ON DELETE CASCADE,
  school_id   bigint REFERENCES school(id),
  token_hash  text NOT NULL UNIQUE,
  ip          text,
  user_agent  text,
  created_at  timestamptz NOT NULL DEFAULT now(),
  expires_at  timestamptz NOT NULL,
  revoked_at  timestamptz
);
CREATE INDEX ix_login_session_user ON user_login_session(user_id);

-- ---------- 6. Activity log (append only) ----------
CREATE TABLE activity_log (
  id          bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  school_id   bigint REFERENCES school(id),
  session_id  bigint REFERENCES academic_session(id),
  user_id     bigint REFERENCES app_user(id),
  action      text NOT NULL,          -- login, login_failed, create, update, delete, permission_change ...
  entity      text,                   -- role, app_user, school ...
  entity_id   text,
  summary     text,
  old_data    jsonb,
  new_data    jsonb,
  ip          text,
  user_agent  text,
  created_at  timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX ix_log_school_time ON activity_log(school_id, created_at DESC);
CREATE INDEX ix_log_entity      ON activity_log(entity, entity_id);
CREATE INDEX ix_log_user        ON activity_log(user_id, created_at DESC);

CREATE OR REPLACE FUNCTION activity_log_readonly() RETURNS trigger AS $$
BEGIN RAISE EXCEPTION 'activity_log is append-only'; END $$ LANGUAGE plpgsql;
CREATE TRIGGER trg_log_no_update BEFORE UPDATE OR DELETE ON activity_log
  FOR EACH ROW EXECUTE FUNCTION activity_log_readonly();

-- ---------- 7. General settings ----------
CREATE TABLE setting_definition (
  key         text PRIMARY KEY,            -- e.g. general.date_format
  group_code  text NOT NULL,               -- general, academic, security, print ...
  label_en    text NOT NULL,
  label_hi    text,
  value_type  text NOT NULL CHECK (value_type IN ('text','number','boolean','select','date','json','file')),
  options     jsonb,                       -- for select: [{"value":"dd/mm/yyyy","en":"..","hi":".."}]
  default_value jsonb,
  sort_order  integer NOT NULL DEFAULT 0
);

CREATE TABLE school_setting (
  school_id  bigint NOT NULL REFERENCES school(id),
  key        text   NOT NULL REFERENCES setting_definition(key),
  value      jsonb,
  updated_by bigint REFERENCES app_user(id),
  updated_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (school_id, key)
);
