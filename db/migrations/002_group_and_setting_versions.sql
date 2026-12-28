-- =====================================================================
-- CRUFUS ERP  ·  Step 0 (part 2)
-- Client / Group (organization) level, Group Admin, global settings,
-- settings from a chosen session, settings version history.
-- Safe on a database that already has schools: nothing is lost.
-- =====================================================================

-- ---------- 1. Every school belongs to one client (organization) ----------
ALTER TABLE organization
  ADD COLUMN can_add_schools boolean NOT NULL DEFAULT false,                 -- CRUFUS switches this on for a client
  ADD COLUMN max_schools     integer CHECK (max_schools IS NULL OR max_schools > 0); -- NULL = no limit
CREATE TRIGGER trg_org_upd BEFORE UPDATE ON organization FOR EACH ROW EXECUTE FUNCTION set_updated_at();

-- Old schools without a client: give each its own. CRUFUS can move them together later.
DO $$
DECLARE s record; o bigint;
BEGIN
  FOR s IN SELECT id, name, name_hi FROM school WHERE organization_id IS NULL ORDER BY id LOOP
    INSERT INTO organization (name, name_hi) VALUES (s.name, s.name_hi) RETURNING id INTO o;
    UPDATE school SET organization_id = o WHERE id = s.id;
  END LOOP;
END $$;
ALTER TABLE school ALTER COLUMN organization_id SET NOT NULL;
CREATE INDEX ix_school_org ON school(organization_id);

-- ---------- 2. Group Admin: one login, all schools of the client ----------
CREATE TABLE organization_admin (
  organization_id bigint NOT NULL REFERENCES organization(id),
  user_id         bigint NOT NULL REFERENCES app_user(id) ON DELETE CASCADE,
  created_by      bigint REFERENCES app_user(id),
  created_at      timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (organization_id, user_id)
);
CREATE INDEX ix_org_admin_user ON organization_admin(user_id);

ALTER TABLE activity_log ADD COLUMN organization_id bigint REFERENCES organization(id);
CREATE INDEX ix_log_org_time ON activity_log(organization_id, created_at DESC) WHERE organization_id IS NOT NULL;

-- ---------- 3. Settings: school value -> client value -> system default ----------
-- session_wise = true : the value can differ from session to session (academic, print ...)
-- session_wise = false: one value, works immediately (security, language ...)
ALTER TABLE setting_definition ADD COLUMN session_wise boolean NOT NULL DEFAULT true;

-- effective_from = start date of the session from which the value applies.
-- 1900-01-01 = always. is_custom = false means "stop using own value, follow the level above".
ALTER TABLE school_setting
  ADD COLUMN effective_from date    NOT NULL DEFAULT DATE '1900-01-01',
  ADD COLUMN is_custom      boolean NOT NULL DEFAULT true;
ALTER TABLE school_setting DROP CONSTRAINT school_setting_pkey;
ALTER TABLE school_setting ADD PRIMARY KEY (school_id, key, effective_from);

CREATE TABLE organization_setting (
  organization_id bigint  NOT NULL REFERENCES organization(id),
  key             text    NOT NULL REFERENCES setting_definition(key),
  effective_from  date    NOT NULL DEFAULT DATE '1900-01-01',
  value           jsonb,
  is_custom       boolean NOT NULL DEFAULT true,
  updated_by      bigint REFERENCES app_user(id),
  updated_at      timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (organization_id, key, effective_from)
);

-- The date used to look up the settings of a session: its MIDDLE day.
-- So a small correction of the session's start date does not lose its settings,
-- and a client-wide date also works when schools start a few weeks apart.
CREATE FUNCTION setting_date(p_school bigint, p_session bigint DEFAULT NULL) RETURNS date AS $$
  SELECT COALESCE(
    (SELECT start_date + (end_date - start_date) / 2 FROM academic_session
      WHERE school_id = p_school AND CASE WHEN p_session IS NULL THEN is_current ELSE id = p_session END),
    current_date)
$$ LANGUAGE sql STABLE;

CREATE FUNCTION effective_settings(p_school bigint, p_on date)
RETURNS TABLE (key text, value jsonb, source text, global_value jsonb) AS $$
  SELECT d.key,
         CASE WHEN s.is_custom THEN s.value WHEN o.is_custom THEN o.value ELSE d.default_value END,
         CASE WHEN s.is_custom THEN 'school' WHEN o.is_custom THEN 'global' ELSE 'default' END,
         CASE WHEN o.is_custom THEN o.value ELSE d.default_value END
  FROM setting_definition d
  JOIN school sc ON sc.id = p_school
  LEFT JOIN LATERAL (SELECT x.value, x.is_custom FROM school_setting x
     WHERE x.school_id = p_school AND x.key = d.key AND x.effective_from <= p_on ORDER BY x.effective_from DESC LIMIT 1) s ON true
  LEFT JOIN LATERAL (SELECT x.value, x.is_custom FROM organization_setting x
     WHERE x.organization_id = sc.organization_id AND x.key = d.key AND x.effective_from <= p_on ORDER BY x.effective_from DESC LIMIT 1) o ON true
$$ LANGUAGE sql STABLE;

-- ---------- 4. Version history (append only). snapshot = all own values after the change ----------
CREATE TABLE setting_version (
  id              bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  organization_id bigint REFERENCES organization(id),
  school_id       bigint REFERENCES school(id),
  version_no      integer NOT NULL,
  kind            text NOT NULL CHECK (kind IN ('initial','publish','restore','copy','global_overwrite')),
  effective_from  date,
  note            text,
  changes         jsonb NOT NULL DEFAULT '[]',
  snapshot        jsonb NOT NULL DEFAULT '[]',   -- [{key, effective_from, value, is_custom}]
  restored_from   integer,
  created_by      bigint REFERENCES app_user(id),
  created_at      timestamptz NOT NULL DEFAULT now(),
  CHECK (num_nonnulls(organization_id, school_id) = 1)
);
CREATE UNIQUE INDEX uq_setver_school ON setting_version(school_id, version_no) WHERE school_id IS NOT NULL;
CREATE UNIQUE INDEX uq_setver_org    ON setting_version(organization_id, version_no) WHERE organization_id IS NOT NULL;

CREATE FUNCTION setting_version_readonly() RETURNS trigger AS $$
BEGIN RAISE EXCEPTION 'setting_version is append-only'; END $$ LANGUAGE plpgsql;
CREATE TRIGGER trg_setver_no_update BEFORE UPDATE OR DELETE ON setting_version
  FOR EACH ROW EXECUTE FUNCTION setting_version_readonly();

-- Version 1 of everything that already exists
INSERT INTO setting_version (school_id, version_no, kind, note, snapshot)
SELECT s.id, 1, 'initial', 'Starting settings', COALESCE((
  SELECT jsonb_agg(jsonb_build_object('key', x.key, 'effective_from', x.effective_from, 'value', x.value, 'is_custom', x.is_custom) ORDER BY x.key)
  FROM school_setting x WHERE x.school_id = s.id), '[]') FROM school s;
INSERT INTO setting_version (organization_id, version_no, kind, note)
SELECT id, 1, 'initial', 'Starting settings' FROM organization;
