/**
 * Settings engine.
 *
 *   value used = school's own value -> client (group) value -> system default
 *
 * - Each own value has an "effective_from" date = start of the session from
 *   which it applies. Older sessions keep their old value.
 * - session_wise = false (security, language ...) always works immediately.
 * - Every publish / restore saves a new version with a full snapshot.
 * - Preview runs the REAL change and rolls it back, so what the user sees in
 *   the preview is exactly what publish will do.
 */
const { q, tx } = require('../db');
const { E } = require('./errors');

const ALWAYS = '1900-01-01';
const SCOPES = {
  school:       { table: 'school_setting',       col: 'school_id',       parent: 'school' },
  organization: { table: 'organization_setting', col: 'organization_id', parent: 'organization' },
};
const same = (a, b) => JSON.stringify(a ?? null) === JSON.stringify(b ?? null);

/** Read one setting. sessionId blank = current session. In modules pass req.ctx.sessionId. */
async function getSetting(schoolId, key, db = { query: q }, sessionId = null) {
  const { rows: [r] } = await db.query(
    'SELECT value FROM effective_settings($1, setting_date($1, $2)) WHERE key = $3', [schoolId, sessionId, key]);
  return r ? r.value : null;
}

// Safety limits so nobody can lock everybody out by mistake
const LIMITS = { 'security.password_min_length': [6, 32], 'security.max_failed_logins': [3, 20], 'security.lock_minutes': [1, 1440],
  'security.login_valid_hours': [1, 720], 'academic.session_start_month': [1, 12] };
function checkValue(def, v) {
  switch (def.value_type) {
    case 'number': if (typeof v !== 'number' || !Number.isFinite(v)) throw E.bad(`${def.key}: number required`); break;
    case 'boolean': if (typeof v !== 'boolean') throw E.bad(`${def.key}: true/false required`); break;
    case 'select': if (!(def.options || []).some((o) => o.value === v)) throw E.bad(`${def.key}: not an allowed option`); break;
    case 'date': if (typeof v !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(v)) throw E.bad(`${def.key}: YYYY-MM-DD required`); break;
    case 'text': case 'file': if (typeof v !== 'string' || v.length > 1000) throw E.bad(`${def.key}: text required`); break;
    default: if (v === undefined || v === null) throw E.bad(`${def.key}: value required`); break; // json
  }
  const l = LIMITS[def.key];
  if (l && (v < l[0] || v > l[1])) throw E.bad(`${def.key}: must be ${l[0]}-${l[1]}`);
}

async function definitions(db) {
  const { rows } = await db.query('SELECT * FROM setting_definition ORDER BY group_code, sort_order');
  return new Map(rows.map((d) => [d.key, d]));
}
async function ownRows(db, scope) {
  const s = SCOPES[scope.type];
  const { rows } = await db.query(
    `SELECT key, effective_from::text AS effective_from, value, is_custom FROM ${s.table} WHERE ${s.col} = $1 ORDER BY key, effective_from`, [scope.id]);
  return rows;
}
/** Own value of one key on a date (undefined = nothing set at this level) */
const at = (rows, key, on) => rows.filter((r) => r.key === key && r.effective_from <= on).at(-1);

async function lastVersion(db, scope) {
  const { rows: [r] } = await db.query(`SELECT COALESCE(max(version_no), 0) AS n FROM setting_version WHERE ${SCOPES[scope.type].col} = $1`, [scope.id]);
  return r.n;
}

async function saveVersion(db, req, scope, { kind, effectiveFrom = null, note = null, changes = [], restoredFrom = null, rows }) {
  const no = (await lastVersion(db, scope)) + 1;
  await db.query(
    `INSERT INTO setting_version (${SCOPES[scope.type].col}, version_no, kind, effective_from, note, changes, snapshot, restored_from, created_by)
     VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9)`,
    [scope.id, no, kind, effectiveFrom, note, JSON.stringify(changes), JSON.stringify(rows || await ownRows(db, scope)), restoredFrom, req?.ctx?.userId || null]);
  return no;
}

/** Replace the own rows of one key */
async function writeKey(db, req, scope, key, rows) {
  const s = SCOPES[scope.type];
  await db.query(`DELETE FROM ${s.table} WHERE ${s.col} = $1 AND key = $2`, [scope.id, key]);
  for (const r of rows) await db.query(
    `INSERT INTO ${s.table} (${s.col}, key, effective_from, value, is_custom, updated_by) VALUES ($1,$2,$3,$4,$5,$6)`,
    [scope.id, key, r.effective_from, r.is_custom ? JSON.stringify(r.value) : null, r.is_custom, req.ctx.userId]);
}

/**
 * The one place where settings change. Must run inside tx().
 *   edit    = { values: {key: v}, reset: [key], replaceLater }   or   { restore: version_no }
 *   from    = start date of the session from which it applies
 * Past sessions (before `from`) are never touched.
 */
async function change(db, req, scope, edit, { from, baseVersion, note, kind }) {
  const s = SCOPES[scope.type];
  await db.query(`SELECT id FROM ${s.parent} WHERE id = $1 FOR UPDATE`, [scope.id]); // one publish at a time
  const current = await lastVersion(db, scope);
  if (baseVersion !== undefined && baseVersion !== current) {
    throw E.conflict('Settings were changed by someone else after your preview. Please preview again.', { base_version: baseVersion, current_version: current });
  }
  const defs = await definitions(db);
  const before = await ownRows(db, scope);
  const startOf = (key) => (defs.get(key).session_wise ? from : ALWAYS);
  const warnings = [];
  let keys, plan;

  if (edit.restore !== undefined) {
    const { rows: [v] } = await db.query(`SELECT snapshot FROM setting_version WHERE ${s.col} = $1 AND version_no = $2`, [scope.id, edit.restore]);
    if (!v) throw E.notFound('Version not found');
    const snap = v.snapshot.filter((r) => defs.has(r.key));
    for (const r of snap) if (r.is_custom) checkValue(defs.get(r.key), r.value);
    keys = [...new Set([...before, ...snap].map((r) => r.key))];
    plan = (key) => {
      const start = startOf(key), older = before.filter((r) => r.key === key && r.effective_from < start);
      const was = at(snap, key, start), out = [...older];
      if (was ? !(older.length === 0 && !was.is_custom) : older.length) {
        const row = was || { value: null, is_custom: false };
        const prev = older.at(-1);
        if (!prev || prev.is_custom !== row.is_custom || !same(prev.value, row.value)) out.push({ effective_from: start, value: row.value, is_custom: row.is_custom });
      }
      return [...out, ...snap.filter((r) => r.key === key && r.effective_from > start)];
    };
  } else {
    const values = edit.values || {}, reset = edit.reset || [];
    keys = [...new Set([...Object.keys(values), ...reset])];
    if (!keys.length) throw E.bad('Nothing to save');
    const unknown = keys.filter((k) => !defs.has(k));
    if (unknown.length) throw E.bad('Unknown setting', { unknown });
    const both = reset.filter((k) => Object.hasOwn(values, k));
    if (both.length) throw E.bad('Same setting cannot be both changed and reset', { keys: both });
    for (const k of Object.keys(values)) checkValue(defs.get(k), values[k]);
    plan = (key) => {
      const start = startOf(key), mine = before.filter((r) => r.key === key);
      const older = mine.filter((r) => r.effective_from < start);
      const later = mine.filter((r) => r.effective_from > start);
      const row = Object.hasOwn(values, key) ? { value: values[key], is_custom: true } : { value: null, is_custom: false };
      if (later.length && !edit.replaceLater) warnings.push({ code: 'LATER_CHANGE_SCHEDULED', key, from: later.map((r) => r.effective_from),
        message: 'A change for a later session is already published and will still apply from that session' });
      const needed = row.is_custom || older.length || later.length;
      return [...older, ...(needed ? [{ effective_from: start, ...row }] : []), ...(edit.replaceLater || !defs.get(key).session_wise ? [] : later)];
    };
  }

  const changes = [];
  for (const key of keys) {
    const old = before.filter((r) => r.key === key), next = plan(key);
    const strip = (rows) => rows.map((r) => [r.effective_from, r.is_custom, r.value ?? null]);
    if (same(strip(old), strip(next))) continue;
    await writeKey(db, req, scope, key, next);
    const o = at(old, key, startOf(key)), n = at(next.map((r) => ({ ...r, key })), key, startOf(key));
    // null = no own value, follows the level above
    changes.push({ key, effective_from: startOf(key) === ALWAYS ? null : from, old: o?.is_custom ? o.value : null, new: n?.is_custom ? n.value : null });
  }
  if (!changes.length) return { version_no: current, base_version: current, changes, warnings };
  const no = await saveVersion(db, req, scope, { kind: kind || (edit.restore !== undefined ? 'restore' : 'publish'),
    effectiveFrom: from === ALWAYS ? null : from, note, changes, restoredFrom: edit.restore ?? null });
  return { version_no: no, base_version: current, changes, warnings };
}

/** What each school really gets, for its current and later sessions */
async function picture(db, schoolIds) {
  const { rows } = await db.query(
    `SELECT sc.id AS school_id, sc.name AS school_name, a.id AS session_id, a.name AS session_name, a.start_date::text AS start_date,
            COALESCE(a.start_date < c.start_date OR a.status = 'locked', false) AS is_closed, e.key, e.value, e.source
     FROM school sc
     LEFT JOIN academic_session a ON a.school_id = sc.id
     LEFT JOIN academic_session c ON c.school_id = sc.id AND c.is_current
     CROSS JOIN LATERAL effective_settings(sc.id, setting_date(sc.id, a.id)) e
     WHERE sc.id = ANY($1::bigint[]) ORDER BY sc.id, a.start_date, e.key`, [schoolIds]);
  return rows;
}
function compare(before, after, defs) {
  const id = (r) => `${r.school_id}|${r.session_id}|${r.key}`;
  const old = new Map(before.map((r) => [id(r), r])), done = new Set();
  return after.flatMap((n) => {
    const o = old.get(id(n));
    if (!o || (same(o.value, n.value) && o.source === n.source)) return [];
    const wise = defs.get(n.key).session_wise;
    if (!wise) { // one value for all sessions: report it once
      if (done.has(`${n.school_id}|${n.key}`)) return [];
      done.add(`${n.school_id}|${n.key}`);
    }
    return [{ school_id: n.school_id, school_name: n.school_name, session_id: wise ? n.session_id : null, session_name: wise ? n.session_name : null,
      applies: wise ? 'session' : 'immediately', is_closed: wise && n.is_closed, key: n.key,
      old_value: o.value, new_value: n.value, old_source: o.source, new_source: n.source, value_changes: !same(o.value, n.value) }];
  });
}

/** Run fn in a transaction and always undo it. Returns what fn returned. */
async function dryRun(fn) {
  const undo = new Error('dry run');
  let out;
  try { await tx(async (db) => { out = await fn(db); throw undo; }); } catch (e) { if (e !== undo) throw e; }
  return out;
}

async function listVersions(scope, { page, limit }) {
  const col = SCOPES[scope.type].col;
  const { rows: [{ total }] } = await q(`SELECT count(*)::int AS total FROM setting_version WHERE ${col} = $1`, [scope.id]);
  const { rows } = await q(
    `SELECT v.version_no, v.kind, v.effective_from, v.note, v.changes, v.restored_from, v.created_at, u.full_name AS created_by
     FROM setting_version v LEFT JOIN app_user u ON u.id = v.created_by WHERE v.${col} = $1 ORDER BY v.version_no DESC LIMIT $2 OFFSET $3`,
    [scope.id, limit, (page - 1) * limit]);
  return { total, page, limit, rows };
}

module.exports = { getSetting, checkValue, definitions, ownRows, at, change, picture, compare, dryRun, listVersions, lastVersion, saveVersion, ALWAYS };
