/** Student records: read, save, class / section / subjects, status, login */
const crypto = require('crypto');
const bcrypt = require('bcryptjs');
const { E } = require('./errors');
const { audit } = require('./audit');
const M = require('./masters');
const F = require('./forms');
const { nextNumber } = require('./numbering');
const { bumpPermVersion } = require('./permissions');
const { getSetting } = require('./settings');

/** WHERE part for the permission scope: all / assigned (classes given to the teacher) / own (the student) */
function scopeSql(req, p, sessionId = req.ctx.sessionId) {
  if (req.scope === 'all') return 'true';
  p.push(req.ctx.userId); const u = `$${p.length}`;
  if (req.scope === 'own') return `st.user_id = ${u}`;
  p.push(sessionId);
  return `EXISTS (SELECT 1 FROM user_class uc WHERE uc.user_id = ${u} AND uc.session_id = $${p.length} AND uc.school_id = st.school_id AND uc.class_id = e.class_id AND (uc.section_id IS NULL OR uc.section_id = e.section_id))`;
}
async function mustClassScope(db, req, classId, sectionId) {
  if (req.scope === 'all') return;
  const { rowCount } = req.scope === 'own' ? { rowCount: 0 } : await db.query(
    'SELECT 1 FROM user_class WHERE user_id = $1 AND session_id = $2 AND school_id = $3 AND class_id = $4 AND (section_id IS NULL OR section_id = $5)', [req.ctx.userId, req.ctx.sessionId, req.ctx.schoolId, classId, sectionId || null]);
  if (!rowCount) throw E.forbidden('This class is not given to you');
}

/** One student with the enrollment of the selected session (or the latest one before / after it) */
async function getStudent(db, req, id, { lock } = {}) {
  const p = [id, req.ctx.schoolId, req.ctx.sessionId];
  const scope = scopeSql(req, p);
  if (lock) await db.query('SELECT 1 FROM student WHERE id = $1 AND school_id = $2 FOR UPDATE', [id, req.ctx.schoolId]);
  const { rows: [s] } = await db.query(
    `SELECT st.*, row_to_json(e) AS enrollment FROM student st
     LEFT JOIN LATERAL (SELECT x.*, a.name AS session_name FROM student_enrollment x JOIN academic_session a ON a.id = x.session_id WHERE x.student_id = st.id ORDER BY (x.session_id = $3) DESC, a.start_date DESC LIMIT 1) e ON true
     WHERE st.id = $1 AND st.school_id = $2 AND NOT st.is_deleted AND ${scope}`, p);
  if (!s) throw E.notFound('Student not found');
  return s;
}
/** Stored columns + data -> the values of the form */
const valuesOf = (s) => ({ ...s.data, ...Object.fromEntries(Object.entries(F.CORE).filter(([, c]) => s[c] !== null && s[c] !== undefined).map(([k, c]) => [k, s[c]])) });
function splitValues(v) {
  const data = { ...v }, cols = {};
  for (const [k, c] of Object.entries(F.CORE)) { cols[c] = v[k] ?? null; delete data[k]; }
  return { cols, data };
}
const invalid = (errors) => E.bad(errors[0].label ? `${errors[0].label}: ${errors[0].message}` : errors[0].message, errors);

/** Same Aadhaar / PEN / APAAR already registered -> show whose it is */
async function noTwin(db, req, v, exceptId = 0) {
  const { rows: [me] } = await db.query('SELECT 1 FROM student WHERE id = $1 AND duplicate_ok', [exceptId]); if (me) return; // allowed earlier
  for (const [k, label] of [['aadhaar', 'Aadhaar number'], ['udise_pen', 'UDISE PEN number'], ['apaar', 'APAAR ID']]) {
    if (!v[k]) continue;
    const { rows: [t] } = await db.query(`SELECT id, student_code, sr_no, name_en, father_name, status_code FROM student WHERE school_id = $1 AND ${k} = $2 AND id <> $3 AND NOT is_deleted AND status_code IN ('pending','active','suspended')`, [req.ctx.schoolId, v[k], exceptId]);
    if (t) throw E.conflict(`This ${label} is already registered: ${t.name_en}, ID ${t.student_code}`, { field: k, student: t });
  }
}

/** Class, section, stream, subjects, roll no. Fills what is not given from `old`. */
async function checkPlacement(db, req, b, old = null, { capacity = true } = {}) {
  const scope = M.scopeOfReq(req), pick = (k, d = null) => (b[k] !== undefined ? b[k] : old ? old[k] : d);
  const c = { class_id: pick('class_id'), section_id: pick('section_id'), stream_id: pick('stream_id'), subject_group_id: pick('subject_group_id'), subject_ids: pick('subject_ids', []) || [] };
  const same = (k) => old && JSON.stringify(old[k]) === JSON.stringify(c[k]);
  const fits = (i, label) => { if (i.class_ids.length && !i.class_ids.includes(c.class_id)) throw E.bad(`${label} "${i.name_en}" is not for this class`); };
  if (!c.class_id) throw E.bad('Select the class');
  if (!same('class_id')) await M.mustItem(db, scope, 'class', c.class_id, 'Class');
  const moved = !same('class_id') || !same('section_id');
  if (c.section_id && moved) {
    const s = await M.mustItem(db, scope, 'section', c.section_id, 'Section'); fits(s, 'Section');
    if (capacity && s.extra.capacity) {
      await db.query('SELECT pg_advisory_xact_lock(hashtextextended($1, 0))', [`class:${req.ctx.sessionId}:${c.class_id}:${c.section_id}`]);
      const { rows: [{ n }] } = await db.query(`SELECT count(*)::int AS n FROM student_enrollment e JOIN student st ON st.id = e.student_id WHERE e.session_id = $1 AND e.class_id = $2 AND e.section_id = $3 AND e.outcome IS NULL AND NOT st.is_deleted AND st.status_code IN ('pending','active','suspended')`, [req.ctx.sessionId, c.class_id, c.section_id]);
      if (n >= s.extra.capacity) throw E.conflict(`Section ${s.name_en} is full (${s.extra.capacity} seats)`);
    }
  }
  if (c.stream_id && (!same('stream_id') || !same('class_id'))) fits(await M.mustItem(db, scope, 'stream', c.stream_id, 'Stream'), 'Stream');
  if (!(same('class_id') && same('subject_group_id') && same('subject_ids'))) {
    if (new Set(c.subject_ids).size !== c.subject_ids.length) throw E.bad('The same subject is selected twice');
    const group = c.subject_group_id ? await M.mustItem(db, scope, 'subject_group', c.subject_group_id, 'Subject group') : null;
    if (group) fits(group, 'Subject group');
    for (const id of c.subject_ids) fits(await M.mustItem(db, scope, 'subject', id, 'Subject'), 'Subject');
    const slots = group?.extra?.slots;
    if (slots?.length && c.subject_ids.length) { // Select-1, Select-2 ... each row has its own list
      if (c.subject_ids.length !== slots.length) throw E.bad(`${group.name_en}: ${slots.length} subjects must be selected`);
      c.subject_ids.forEach((id, n) => { if (!slots[n].includes(id)) throw E.bad(`Select-${n + 1}: this subject is not in the list of ${group.name_en}`); });
    }
  }
  return c;
}
async function rollNo(db, sessionId, c, wanted, enrollmentId = 0) {
  await db.query('SELECT pg_advisory_xact_lock(hashtextextended($1, 0))', [`roll:${sessionId}:${c.class_id}:${c.section_id || 0}`]);
  if (!wanted) {
    const { rows: [{ n }] } = await db.query('SELECT COALESCE(max(roll_no), 0) + 1 AS n FROM student_enrollment WHERE session_id = $1 AND class_id = $2 AND section_id IS NOT DISTINCT FROM $3::bigint AND id <> $4', [sessionId, c.class_id, c.section_id, enrollmentId]);
    return n;
  }
  const { rowCount } = await db.query('SELECT 1 FROM student_enrollment WHERE session_id = $1 AND class_id = $2 AND section_id IS NOT DISTINCT FROM $3::bigint AND roll_no = $4 AND id <> $5', [sessionId, c.class_id, c.section_id, wanted, enrollmentId]);
  if (rowCount) throw E.conflict(`Roll no. ${wanted} is already given in this class`);
  return wanted;
}

/** Used by admission and by the Excel import. rec = { placement, roll_no, values, status, student_code, sr_no, ... } already checked */
async function insertStudent(db, req, { placement, roll_no, values, status = 'pending', student_code, sr_no = null, is_new = true, batchId = null, level = 'full', duplicateOk = false }) {
  const { schoolId, sessionId, userId } = req.ctx, { cols, data } = splitValues(values);
  const code = student_code || await nextNumber(db, schoolId, sessionId, 'student_id'), names = Object.keys(cols), admissionNo = batchId ? null : await nextNumber(db, schoolId, sessionId, 'admission_no');
  const { rows: [s] } = await db.query(
    `INSERT INTO student (school_id, student_code, sr_no, admission_session_id, status_code, data, created_by, import_batch_id, admission_no, form_level, duplicate_ok, ${names.join(', ')})
     VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,${names.map((_, n) => `$${n + 12}`).join(',')}) RETURNING *`, [schoolId, code, sr_no, sessionId, status, JSON.stringify(data), userId, batchId, admissionNo, level, duplicateOk, ...names.map((k) => cols[k])]);
  const roll = await rollNo(db, sessionId, placement, roll_no);
  const { rows: [e] } = await db.query(
    `INSERT INTO student_enrollment (school_id, student_id, session_id, class_id, section_id, stream_id, subject_group_id, subject_ids, roll_no, is_new) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10) RETURNING *`,
    [schoolId, s.id, sessionId, placement.class_id, placement.section_id, placement.stream_id, placement.subject_group_id, placement.subject_ids, roll, is_new]);
  return { ...s, enrollment: e };
}

/** Student login: username = Student ID, one-time password shown once */
async function createLogin(db, req, s) {
  const min = Number(await getSetting(req.ctx.schoolId, 'security.password_min_length', db)) || 8;
  const abc = 'abcdefghjkmnpqrstuvwxyz', pw = Array.from({ length: Math.max(4, min - 4) }, () => abc[crypto.randomInt(abc.length)]).join('') + crypto.randomInt(1000, 9999);
  const hash = await bcrypt.hash(pw, 10);
  if (s.user_id) {
    const { rows: [u] } = await db.query('UPDATE app_user SET password_hash = $2, must_change_password = true, failed_attempts = 0, locked_until = NULL WHERE id = $1 RETURNING username', [s.user_id, hash]);
    await require('./tokens').revokeAllSessions(db, s.user_id);
    return { username: u.username, password: pw };
  }
  const { rows: [role] } = await db.query("SELECT id FROM role WHERE school_id = $1 AND system_kind = 'student' AND is_active", [req.ctx.schoolId]);
  if (!role) return { error: 'No active "Student" role, login was not created' };
  let username = s.student_code; // usernames are common to all schools
  if ((await db.query('SELECT 1 FROM app_user WHERE lower(username) = lower($1)', [username])).rowCount) username = `${req.ctx.school.code}-${s.student_code}`;
  const { rows: [u] } = await db.query(
    `INSERT INTO app_user (username, full_name, mobile, password_hash, user_type, must_change_password, created_by) VALUES ($1,$2,$3,$4,'student',true,$5) RETURNING id`, [username, s.name_en, s.mobile, hash, req.ctx.userId]);
  await db.query('INSERT INTO user_school (user_id, school_id, is_default) VALUES ($1,$2,true)', [u.id, req.ctx.schoolId]);
  await db.query('INSERT INTO user_role (user_id, school_id, role_id) VALUES ($1,$2,$3)', [u.id, req.ctx.schoolId, role.id]);
  await db.query('UPDATE student SET user_id = $2 WHERE id = $1', [s.id, u.id]);
  return { username, password: pw };
}
async function setStatus(db, req, s, status, reason, on = F.today()) {
  await db.query('UPDATE student SET status_code = $2, status_reason = $3, status_on = $4 WHERE id = $1', [s.id, status, reason || null, on]);
  if (s.user_id) await bumpPermVersion(db, req.ctx.schoolId); // rights on the student page change at once
}

/** ids in values -> names, for print, export and certificates */
async function display(db, req, sections, values, enrollment = {}) {
  const fields = sections.flatMap((s) => s.fields), scope = M.scopeOfReq(req);
  const items = await M.byIds(db, scope, [...fields.filter((f) => f.master_type).flatMap((f) => values[f.field_key] ?? []), values.gender, enrollment.class_id, enrollment.section_id, enrollment.stream_id, enrollment.subject_group_id, ...(enrollment.subject_ids || [])]);
  const name = (id) => items.get(id)?.name_en ?? '', auto = F.autoValues(sections, values, items), text = {};
  const mates = fields.filter((f) => f.field_type === 'students').flatMap((f) => values[f.field_key] || []);
  const mate = new Map(mates.length ? (await db.query('SELECT id, name_en, student_code FROM student WHERE school_id = $1 AND id = ANY($2::bigint[])', [req.ctx.schoolId, mates])).rows.map((s) => [s.id, `${s.name_en} (${s.student_code})`]) : []);
  const address = (a) => (!a ? '' : a.same_as_permanent ? address(values.permanent_address) : F.ADDRESS.map((k) => a[k]).filter(Boolean).join(', '));
  for (const f of fields) {
    const v = f.field_type === 'auto' ? auto[f.field_key] : values[f.field_key];
    text[f.field_key] = v === undefined || v === null ? '' : f.master_type ? [v].flat().map(name).join(', ') : f.field_type === 'yesno' ? (v ? 'Yes' : 'No') : f.field_type === 'address' ? address(v) : f.field_type === 'date' ? v.split('-').reverse().join('/') : f.field_type === 'students' ? v.map((i) => mate.get(i) || '').filter(Boolean).join(', ') : Array.isArray(v) ? v.join(', ') : String(v);
  }
  return { text, auto, items, name };
}
const maskAadhaar = (v) => (v ? `XXXX-XXXX-${v.slice(-4)}` : v);
module.exports = { scopeSql, mustClassScope, getStudent, valuesOf, splitValues, invalid, noTwin, checkPlacement, rollNo, insertStudent, createLogin, setStatus, display, maskAadhaar };
