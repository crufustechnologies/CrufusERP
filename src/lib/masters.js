/**
 * Master engine. Every simple list (class, category, village, fee head ...) goes through here.
 *   scope = { orgId, schoolId }   schoolId null = client / group level
 * system list -> client changes -> school changes  (see effective_master in migration 003)
 */
const { q } = require('../db');
const { E } = require('./errors');
const { audit } = require('./audit');

const DB = { query: q };
const scopeOfReq = (req) => ({ orgId: req.ctx.organizationId, schoolId: req.ctx.schoolId });
const slug = (s) => String(s).toLowerCase().normalize('NFKD').replace(/[^a-z0-9]+/g, '_').replace(/^_+|_+$/g, '').slice(0, 40);
const ownsItem = (s, i) => (s.schoolId ? i.level === 'school' : i.level === 'global');
const auditTo = (s) => (s.schoolId ? {} : { schoolId: null, organizationId: s.orgId });

async function getType(db, scope, code) {
  const { rows: [t] } = await db.query(
    `SELECT * FROM master_type WHERE code = $1 AND ((organization_id IS NULL AND school_id IS NULL) OR organization_id = $2 OR school_id = $3)`, [code, scope.orgId, scope.schoolId]);
  if (!t) throw E.notFound('Master not found');
  return t;
}

async function list(db, scope, type, f = {}) {
  const p = [scope.orgId, scope.schoolId, type], w = ['NOT m.is_deleted'];
  const add = (sql, v) => { p.push(v); w.push(sql.replaceAll('?', `$${p.length}`)); };
  if (f.active) w.push('m.is_active');
  if (f.status) add('m.is_active = ?', f.status === 'active');
  if (f.parent_id) add('m.parent_id = ?', f.parent_id);
  if (f.class_id) add("(m.class_ids = '{}' OR ? = ANY(m.class_ids))", f.class_id);
  if (f.q) add('(m.name_en ILIKE ? OR m.name_hi ILIKE ? OR m.short_name ILIKE ? OR m.code ILIKE ?)', `%${f.q.replace(/[\\%_]/g, '\\$&')}%`);
  const from = `FROM effective_master($1, $2, $3) m LEFT JOIN LATERAL effective_master($1, $2, NULL, ARRAY[m.parent_id]) pm ON m.parent_id IS NOT NULL WHERE ${w.join(' AND ')}`;
  const order = 'ORDER BY m.sort_order, m.name_en, m.id';
  if (!f.limit) return (await db.query(`SELECT m.*, pm.name_en AS parent_name_en, pm.name_hi AS parent_name_hi, pm.code AS parent_code ${from} ${order}`, p)).rows;
  const { rows: [{ total }] } = await db.query(`SELECT count(*)::int AS total ${from}`, p);
  const { rows } = await db.query(`
    SELECT data.*, creator.full_name AS created_name, base.created_at,
      editor.full_name AS modified_name, changes.modified_at
    FROM (SELECT m.*, pm.name_en AS parent_name_en, pm.name_hi AS parent_name_hi, pm.code AS parent_code
          ${from} ${order} LIMIT ${f.limit} OFFSET ${(f.page - 1) * f.limit}) data
    JOIN master_item base ON base.id = data.id
    LEFT JOIN app_user creator ON creator.id = base.created_by
    LEFT JOIN LATERAL (
      SELECT updated_at AS modified_at, updated_by FROM master_override
        WHERE item_id = data.id AND (organization_id = $1 OR school_id = $2)
      UNION ALL SELECT base.updated_at, base.updated_by WHERE base.updated_at > base.created_at
      ORDER BY modified_at DESC LIMIT 1
    ) changes ON true
    LEFT JOIN app_user editor ON editor.id = changes.updated_by
    ORDER BY data.sort_order, data.name_en, data.id`, p);
  return { total, page: f.page, limit: f.limit, rows };
}

/** id -> item, as this school sees it (deleted ones too, so old records still show a name) */
async function byIds(db, scope, ids) {
  const list = [...new Set(ids.filter((x) => Number.isInteger(x)))];
  if (!list.length) return new Map();
  const { rows } = await db.query('SELECT * FROM effective_master($1, $2, NULL, $3)', [scope.orgId, scope.schoolId, list]);
  return new Map(rows.map((r) => [r.id, r]));
}
/** Item that may be chosen now: right list, exists, applicable */
async function mustItem(db, scope, type, id, label = type) {
  const i = (await byIds(db, scope, [id])).get(id);
  if (!i || i.type_code !== type || i.is_deleted) throw E.bad(`${label}: not in the list`);
  if (!i.is_active) throw E.bad(`${label}: "${i.name_en}" is not applicable`);
  return i;
}
async function byCode(db, scope, type, code) {
  const { rows: [i] } = await db.query('SELECT * FROM effective_master($1, $2, $3) WHERE code = $4', [scope.orgId, scope.schoolId, type, code]);
  return i;
}
/** village -> block -> tehsil -> district -> state -> country */
async function path(db, scope, id) {
  const out = [];
  for (let next = id; next && out.length < 10;) {
    const i = (await byIds(db, scope, [next])).get(next);
    if (!i) break;
    out.push(i); next = i.parent_id;
  }
  return out;
}

/** Where is this item used? Only records of the schools this change can reach are checked. */
async function usage(db, scope, item) {
  const { rows: schools } = scope.schoolId ? { rows: [{ id: scope.schoolId }] } : await db.query('SELECT id FROM school WHERE organization_id = $1', [scope.orgId]);
  const s = schools.map((x) => x.id), used = [];
  const check = async (what, sql, params = [s, item.id]) => { const { rowCount } = await db.query(`${sql} LIMIT 1`, params); if (rowCount) used.push(what); };
  await check('other master items', `SELECT 1 FROM unnest($1::bigint[]) sc(id) CROSS JOIN LATERAL effective_master($3, sc.id) m
    WHERE NOT m.is_deleted AND m.id <> $2 AND (m.parent_id = $2 OR $2 = ANY(m.class_ids)
      OR (m.type_code = 'subject_group' AND jsonb_path_exists(m.extra, '$.slots[*][*] ? (@ == $i)', jsonb_build_object('i', $2::bigint))))`, [s, item.id, scope.orgId]);
  await check('students', `SELECT 1 FROM student st WHERE st.school_id = ANY($1) AND NOT st.is_deleted AND (st.gender_id = $2
    OR EXISTS (SELECT 1 FROM form_field f WHERE f.school_id = st.school_id AND f.master_type IS NOT NULL AND (st.data -> f.field_key) @> to_jsonb($2::bigint))
    OR jsonb_path_exists(st.data, '$.*.village_id ? (@ == $i)', jsonb_build_object('i', $2::bigint)))`);
  await check('student classes', `SELECT 1 FROM student_enrollment e WHERE e.school_id = ANY($1) AND ($2 IN (e.class_id, e.section_id, e.stream_id, e.subject_group_id) OR $2 = ANY(e.subject_ids))`);
  await check('enquiries', `SELECT 1 FROM enquiry x WHERE x.school_id = ANY($1) AND $2 IN (x.class_id, x.source_id)`);
  await check('documents', `SELECT 1 FROM student_document d WHERE d.school_id = ANY($1) AND d.type_id = $2 AND NOT d.is_deleted`);
  await check('fees', `SELECT 1 FROM fee_receipt r LEFT JOIN fee_receipt_line l ON l.receipt_id = r.id WHERE r.school_id = ANY($1) AND $2 IN (r.mode_id, l.fee_head_id) UNION ALL SELECT 1 FROM admission_fee a WHERE a.school_id = ANY($1) AND $2 IN (a.class_id, a.fee_head_id)`);
  await check('TC records', `SELECT 1 FROM tc_record t WHERE t.school_id = ANY($1) AND $2 IN (t.reason_id, t.conduct_id)`);
  await check('teacher classes', `SELECT 1 FROM user_class u WHERE u.school_id = ANY($1) AND $2 IN (u.class_id, u.section_id)`);
  await check('form settings', `SELECT 1 FROM form_field f WHERE f.school_id = ANY($1) AND ((f.is_active AND $2 = ANY(f.class_ids)) OR EXISTS (SELECT 1 FROM form_field_class c WHERE c.field_id = f.id AND c.class_id = $2))`);
  return used;
}

const EXTRA = {
  text: (v) => typeof v === 'string' && v.length <= 300, number: (v) => typeof v === 'number' && Number.isFinite(v), boolean: (v) => typeof v === 'boolean',
  slots: (v) => Array.isArray(v) && v.length <= 20 && v.every((r) => Array.isArray(r) && r.length > 0 && r.every(Number.isInteger)),
};
/** Checks parent, classes and extra fields of the item being saved */
async function check(db, scope, type, b) {
  if (b.parent_id !== undefined) {
    if (!type.parent_type) { if (b.parent_id) throw E.bad('This list has no parent'); } else {
      if (!b.parent_id) throw E.bad(`Select the ${type.parent_type.replace(/_/g, ' ')}`);
      await mustItem(db, scope, type.parent_type, b.parent_id, 'Parent');
    }
  }
  if (b.class_ids?.length) {
    if (!type.has_classes) throw E.bad('This list is not class-wise');
    const m = await byIds(db, scope, b.class_ids);
    if (b.class_ids.some((id) => m.get(id)?.type_code !== 'class' || m.get(id).is_deleted)) throw E.bad('Unknown class');
  }
  for (const [k, v] of Object.entries(b.extra || {})) {
    const f = type.extra_fields.find((x) => x.key === k);
    if (!f) throw E.bad(`Unknown field ${k}`);
    if (v === null) continue;
    if (!EXTRA[f.type]?.(v) || (f.options && !f.options.includes(v))) throw E.bad(`${f.label_en}: wrong value`);
    if (['min_kb', 'max_kb'].includes(k) && (v < 0 || v > 20480 || (k === 'max_kb' && v < 10))) throw E.bad(`${f.label_en}: 10 KB to 20 MB`);
    if (f.type === 'slots') {
      const m = await byIds(db, scope, v.flat());
      if (v.flat().some((id) => m.get(id)?.type_code !== 'subject' || m.get(id).is_deleted)) throw E.bad(`${f.label_en}: unknown subject`);
    }
  }
}
/** Two people adding the same name at the same time wait for each other */
const lock = (db, scope, type) => db.query('SELECT pg_advisory_xact_lock(hashtextextended($1, 0))', [`master:${scope.orgId}:${type}`]);

async function noDuplicate(db, scope, type, b, exceptId = 0) {
  const { rows } = await db.query(
    `SELECT code, name_en FROM effective_master($1, $2, $3) WHERE NOT is_deleted AND id <> $4
       AND (code = $5 OR (lower(name_en) = lower($6) AND parent_id IS NOT DISTINCT FROM $7::bigint)) LIMIT 1`,
    [scope.orgId, scope.schoolId, type, exceptId, b.code ?? null, b.name_en, b.parent_id ?? null]);
  if (rows.length) throw E.conflict(`"${rows[0].name_en}" (${rows[0].code}) already exists`);
}

async function setDefault(db, scope, type, itemId) {
  const col = scope.schoolId ? 'school_id' : 'organization_id', id = scope.schoolId || scope.orgId;
  await db.query(`INSERT INTO master_default (type_code, ${col}, item_id) VALUES ($1,$2,$3)
    ON CONFLICT (type_code, ${col}) WHERE ${col} IS NOT NULL DO UPDATE SET item_id = EXCLUDED.item_id`, [type, id, itemId]);
}
const getItem = async (db, scope, type, id) => {
  const i = (await byIds(db, scope, [id])).get(id);
  if (!i || i.type_code !== type || i.is_deleted) throw E.notFound('Item not found');
  return i;
};

async function add(db, req, scope, type, b, { quiet } = {}) {
  await lock(db, scope, type.code);
  await check(db, scope, type, { ...b, parent_id: b.parent_id ?? null });
  const code = slug(b.code || b.name_en) || `i${Date.now().toString(36)}${Math.floor(Math.random() * 1e6).toString(36)}`;
  await noDuplicate(db, scope, type.code, { ...b, code });
  const { rows: [{ n }] } = await db.query('SELECT COALESCE(max(sort_order), 0) + 1 AS n FROM effective_master($1, $2, $3) WHERE NOT is_deleted', [scope.orgId, scope.schoolId, type.code]);
  const { rows: [i] } = await db.query(
    `INSERT INTO master_item (type_code, organization_id, school_id, code, name_en, name_hi, short_name, sort_order, parent_id, class_ids, extra, is_active, created_by)
     VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13) RETURNING id`,
    [type.code, scope.schoolId ? null : scope.orgId, scope.schoolId, code, b.name_en, b.name_hi || null, b.short_name || null, b.sort_order ?? n, b.parent_id || null,
     b.class_ids || [], JSON.stringify(b.extra || {}), b.is_active ?? true, req.ctx.userId]);
  if (b.is_default) await setDefault(db, scope, type.code, i.id);
  const out = await getItem(db, scope, type.code, i.id);
  if (!quiet) await audit(db, req, { ...auditTo(scope), action: 'create', entity: `master:${type.code}`, entityId: i.id, summary: `${type.name_en}: ${b.name_en} added`, newData: out });
  return out;
}

/** patch: any of name_en, name_hi, short_name, sort_order, parent_id, class_ids, extra, is_active, is_deleted */
async function edit(db, req, scope, type, id, patch, { quiet, action = 'update' } = {}) {
  await lock(db, scope, type.code);
  const old = await getItem(db, scope, type.code, id);
  if (type.code === 'document_type' && patch.extra) { const x = { ...old.extra, ...patch.extra }; if (x.min_kb && x.min_kb >= (x.max_kb ?? 500)) throw E.bad('Minimum size must be less than maximum size'); }
  if (old.is_locked && (patch.is_active === false || patch.is_deleted)) throw E.forbidden(`"${old.name_en}" is used by the software. It can be renamed, not removed.`);
  await check(db, scope, type, patch);
  if (patch.name_en !== undefined || patch.parent_id !== undefined) {
    await noDuplicate(db, scope, type.code, { name_en: patch.name_en ?? old.name_en, parent_id: patch.parent_id ?? old.parent_id }, id);
  }
  const keys = ['name_en', 'name_hi', 'short_name', 'sort_order', 'parent_id', 'class_ids', 'extra', 'is_active', 'is_deleted'].filter((k) => patch[k] !== undefined);
  if (keys.length) {
    const vals = keys.map((k) => (k === 'extra' ? JSON.stringify(patch.extra) : ['name_hi', 'short_name'].includes(k) ? patch[k] || '' : k === 'parent_id' ? patch[k] || 0 : patch[k]));
    if (ownsItem(scope, old)) {
      await db.query(`UPDATE master_item SET updated_by = $${keys.length + 2}, ${keys.map((k, n) => (k === 'extra' ? `extra = extra || $${n + 2}::jsonb` : k === 'parent_id' ? `parent_id = NULLIF($${n + 2}::bigint, 0)` : `${k} = $${n + 2}`)).join(', ')} WHERE id = $1`, [id, ...vals, req.ctx.userId]);
    } else { // item of a level above: keep only the difference here
      const col = scope.schoolId ? 'school_id' : 'organization_id';
      await db.query(
        `INSERT INTO master_override (item_id, ${col}, updated_by, ${keys.join(', ')}) VALUES ($1,$2,$3,${keys.map((_, n) => `$${n + 4}`).join(',')})
         ON CONFLICT (item_id, ${col}) WHERE ${col} IS NOT NULL DO UPDATE SET updated_by = EXCLUDED.updated_by, updated_at = now(),
         ${keys.map((k) => (k === 'extra' ? "extra = COALESCE(master_override.extra, '{}') || EXCLUDED.extra" : `${k} = EXCLUDED.${k}`)).join(', ')}`,
        [id, scope.schoolId || scope.orgId, req.ctx.userId, ...vals]);
    }
  }
  if (patch.is_default !== undefined && patch.is_default !== old.is_default) await setDefault(db, scope, type.code, patch.is_default ? id : null);
  const now = (await byIds(db, scope, [id])).get(id);
  if (!quiet) await audit(db, req, { ...auditTo(scope), action, entity: `master:${type.code}`, entityId: id, summary: `${type.name_en}: ${old.name_en} ${action === 'delete' ? 'deleted' : 'changed'}`, oldData: old, newData: now });
  return now;
}

async function remove(db, req, scope, type, id) {
  await lock(db, scope, type.code);
  const item = await getItem(db, scope, type.code, id);
  const used = await usage(db, scope, item);
  if (used.length) throw E.conflict(`"${item.name_en}" is in use (${used.join(', ')}). Switch "Applicable" off instead.`, { used_in: used });
  await edit(db, req, scope, type, id, { is_deleted: true, ...(item.is_default ? { is_default: false } : {}) }, { action: 'delete' });
}
module.exports = { DB, scopeOfReq, getType, list, byIds, byCode, mustItem, path, usage, add, edit, remove, getItem, slug, lock, auditTo, ownsItem };
