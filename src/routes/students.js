/**
 * Admission and student records.
 * Admission by one user -> verification by another -> SR number, Active, login.
 */
const router = require('express').Router();
const { z } = require('zod');
const fs = require('fs/promises');
const path = require('path');
const crypto = require('crypto');
const cfg = require('../config');
const { q, tx } = require('../db');
const { E, h } = require('../lib/errors');
const { body, query, idParam } = require('../middleware/validate');
const { can, canAny, requireOpenSession } = require('../middleware/auth');
const { audit } = require('../lib/audit');
const M = require('../lib/masters');
const F = require('../lib/forms');
const S = require('../lib/students');
const A = require('../lib/admission');
const forms = require('../lib/admissionBodies');
const { fitDocument, size } = require('../lib/shrink');
const { receiptsOf } = require('../lib/fees');
const { nextNumber, noteUsed } = require('../lib/numbering');
const { getSetting } = require('../lib/settings');
const { toExcel, sendExcel, upload } = require('../lib/excel');
const { sendTable, schoolHead, page, esc, dmy } = require('../lib/print');

const DB = { query: q }, scope = M.scopeOfReq, id = z.number().int().positive();
const canSeeAadhaar = (req) => req.ctx.perms.has('students.edit') || req.ctx.perms.has('students.approve');

// ---------- list, search, counts, export, print ----------
const listQuery = z.object({
  class_id: z.coerce.number().int().optional(), section_id: z.coerce.number().int().optional(), stream_id: z.coerce.number().int().optional(), gender_id: z.coerce.number().int().optional(),
  status: z.enum(['current', 'incomplete', 'pending', 'active', 'suspended', 'left', 'passed_out', 'dropout', 'rejected', 'all']).default('current'),
  q: z.string().trim().optional(), student_code: z.string().trim().optional(), admission_no: z.string().trim().optional(), sr_no: z.string().trim().optional(), name: z.string().trim().optional(), father_name: z.string().trim().optional(), mother_name: z.string().trim().optional(),
  aadhaar: z.string().trim().optional(), udise_pen: z.string().trim().optional(), mobile: z.string().trim().optional(), roll_no: z.coerce.number().int().optional(),
  filters: z.string().max(2000).optional(),   // any other field of the form: {"category":12,"transport":true,"father_name_hi":"राम"}
  is_new: z.enum(['true', 'false']).optional(), ids: z.string().regex(/^\d+(,\d+){0,999}$/, 'Wrong list').optional(), // marked students
  columns: z.string().max(4000).optional(),   // extra columns for export / print: category,blood_group
  page: z.coerce.number().int().min(1).default(1), limit: z.coerce.number().int().min(1).max(200).default(50),
});
async function where(req) {
  const f = req.q, p = [req.ctx.schoolId, req.ctx.sessionId], w = ['st.school_id = $1', 'e.session_id = $2', 'NOT st.is_deleted'];
  const add = (sql, v) => { p.push(v); w.push(sql.replaceAll('?', `$${p.length}`)); }, like = (v) => `%${v.replace(/[\\%_]/g, '\\$&')}%`;
  w.push(S.scopeSql(req, p));
  if (f.status === 'current') w.push("st.status_code IN ('pending','active','suspended')"); else if (f.status === 'incomplete') w.push("st.status_code = 'pending' AND st.form_level = 'basic'"); else if (f.status !== 'all') add('st.status_code = ?', f.status);
  for (const k of ['class_id', 'section_id', 'stream_id', 'roll_no']) if (f[k]) add(`e.${k} = ?`, f[k]);
  for (const k of ['gender_id', 'student_code', 'admission_no', 'sr_no', 'aadhaar', 'udise_pen', 'mobile']) if (f[k]) add(`st.${k} = ?`, f[k]);
  for (const [k, c] of [['name', 'name_en'], ['father_name', 'father_name'], ['mother_name', 'mother_name']]) if (f[k]) add(`st.${c} ILIKE ?`, like(f[k]));
  if (f.is_new) add('e.is_new = ?', f.is_new === 'true'); if (f.ids) add('st.id = ANY(?::bigint[])', f.ids.split(',').map(Number));
  if (f.q) { p.push(like(f.q), f.q); const a = `$${p.length - 1}`, b = `$${p.length}`; w.push(`(st.name_en ILIKE ${a} OR st.name_hi ILIKE ${a} OR st.father_name ILIKE ${a} OR st.student_code ILIKE ${a} OR st.admission_no ILIKE ${a} OR st.sr_no = ${b} OR st.mobile = ${b} OR st.aadhaar = ${b} OR st.udise_pen = ${b})`); }
  if (f.filters) {
    let o; try { o = JSON.parse(f.filters); } catch { throw E.bad('filters must be JSON'); }
    if (!o || typeof o !== 'object' || Array.isArray(o)) throw E.bad('filters must be an object');
    const fields = new Map((await F.loadForm(DB, scope(req), 'admission', { all: true })).flatMap((s) => s.fields).map((x) => [x.field_key, x]));
    for (const [k, v] of Object.entries(o)) {
      const x = fields.get(k);
      if (['name_hi', 'apaar'].includes(k) && typeof v === 'string') { add(`st.${k} ILIKE ?`, like(v)); continue; }
      if (['dob', 'admission_date'].includes(k) && F.validDate(v)) { add(`st.${k} = ?`, v); continue; }
      if (!x || x.field_type === 'auto' || F.CORE[k]) throw E.bad(`Cannot filter by ${k}`);
      if (typeof v === 'string' && !x.master_type) { p.push(k, like(v)); w.push(`st.data ->> $${p.length - 1} ILIKE $${p.length}`); }
      else if (x.field_type === 'yesno' && v === false) add('NOT st.data @> ?::jsonb', JSON.stringify({ [k]: true }));
      else add('st.data @> ?::jsonb', JSON.stringify({ [k]: x.field_type === 'multiselect' ? [v] : v }));
    }
  }
  return { sql: `FROM student st JOIN student_enrollment e ON e.student_id = st.id WHERE ${w.join(' AND ')}`, p };
}
const ORDER = 'ORDER BY e.class_id, e.section_id NULLS FIRST, e.roll_no, st.id';

router.get('/students', can('students', 'view'), query(listQuery), h(async (req, res) => {
  const { sql, p } = await where(req);
  const { rows: g } = await q(`SELECT st.gender_id, count(*)::int AS total, (count(*) FILTER (WHERE st.status_code <> 'pending'))::int AS registered ${sql} GROUP BY 1`, p);
  const { rows } = await q(`SELECT st.id, st.student_code, st.admission_no, st.form_level, st.sr_no, st.name_en, st.name_hi, st.father_name, st.mother_name, st.dob, st.gender_id, st.mobile, st.aadhaar, st.udise_pen, st.apaar, st.admission_date, st.status_code, st.data,
    e.class_id, e.section_id, e.stream_id, e.roll_no, e.is_new, e.outcome ${sql} ${ORDER} LIMIT ${req.q.limit} OFFSET ${(req.q.page - 1) * req.q.limit}`, p);
  const names = await M.byIds(DB, scope(req), [...g.map((x) => x.gender_id), ...rows.flatMap((r) => [r.class_id, r.section_id, r.stream_id, r.gender_id])]), n = (i) => names.get(i)?.name_en ?? null;
  const cols = await extraColumns(req); for (const x of cols.length ? rows : []) x.display = await shownText(req, cols, x);
  const full = canSeeAadhaar(req), sum = (code) => g.filter((x) => (code ? names.get(x.gender_id)?.code === code : true)).reduce((a, x) => ({ registered: a.registered + x.registered, total: a.total + x.total }), { registered: 0, total: 0 });
  res.json({ counts: { boys: sum('male'), girls: sum('female'), transgender: sum('transgender'), all: sum() }, total: sum().total, page: req.q.page, limit: req.q.limit,
    rows: rows.map(({ data, ...r }) => ({ ...r, aadhaar: full ? r.aadhaar : S.maskAadhaar(r.aadhaar), class: n(r.class_id), section: n(r.section_id), stream: n(r.stream_id), gender: n(r.gender_id) })) });
}));

async function extraColumns(req) {
  if (!req.q.columns) return [];
  const fields = (await F.loadForm(DB, scope(req), 'admission', { all: true })).flatMap((s) => s.fields);
  return req.q.columns.split(',').map((s) => s.trim()).filter(Boolean).map((k) => { const f = fields.find((x) => x.field_key === k); if (!f) throw E.bad(`Unknown column ${k}`); return f; });
}
async function shownText(req, cols, s) {
  const t = (await S.display(DB, req, [{ fields: cols }], S.valuesOf(s), {})).text;
  if (!canSeeAadhaar(req)) for (const f of cols) if (f.field_type === 'aadhaar') t[f.field_key] = S.maskAadhaar(t[f.field_key]);
  return t;
}
/** Columns 1-11 are in every report, as the client's sheet says. More can be added with ?columns= */
async function report(req) {
  const { sql, p } = await where(req);
  const { rows } = await q(`SELECT st.*, row_to_json(e) AS enrollment ${sql} ${ORDER} LIMIT 20000`, p);
  const extra = await extraColumns(req), full = canSeeAadhaar(req), out = [];
  const session = req.ctx.session?.name || '';
  const lists = await M.byIds(DB, scope(req), rows.flatMap((r) => [r.enrollment.class_id, r.enrollment.section_id])), n = (i) => lists.get(i)?.name_en ?? '';
  for (const [i, s] of rows.entries()) {
    const t = extra.length ? await shownText(req, extra, s) : {};
    out.push([i + 1, s.student_code, full ? s.aadhaar : S.maskAadhaar(s.aadhaar), s.udise_pen, s.sr_no, session, s.name_en, s.father_name, s.mother_name, n(s.enrollment.class_id), n(s.enrollment.section_id), s.enrollment.roll_no,
      ...extra.map((f) => t[f.field_key])]);
  }
  return { columns: ['S.N.', 'Student ID', 'Aadhaar No.', 'UDISE PEN No.', 'SR No.', 'Session', "Student's Name", "Father's Name", "Mother's Name", 'Class', 'Section', 'Roll No.', ...extra.map((f) => f.label_en)].map((title) => ({ title })), rows: out };
}
router.get('/students/export', can('students', 'export'), query(listQuery), h(async (req, res) => {
  const r = await report(req);
  await audit(DB, req, { action: 'export', entity: 'student', summary: `${r.rows.length} students exported` });
  sendExcel(res, 'students', await toExcel([{ name: 'Students', ...r }]));
}));
router.get('/students/print', can('students', 'print'), query(listQuery), h(async (req, res) => { const r = await report(req); await sendTable(req, res, 'Student List', r.columns, r.rows); }));

// Number typed on the form: is this student already here? (also finds an old record by SR No.)
router.get('/students/lookup', canAny(['students', 'add'], ['students', 'edit'], ['bulk_import', 'import']), query(z.object({ aadhaar: z.string().optional(), udise_pen: z.string().optional(), apaar: z.string().optional(), sr_no: z.string().optional(), student_code: z.string().optional() })), h(async (req, res) => {
  const [k, v] = Object.entries(req.q).find(([, x]) => x) || []; if (!k) throw E.bad('Type a number to search');
  const { rows } = await q(`SELECT id, student_code, sr_no, name_en, name_hi, father_name, mother_name, dob, status_code, status_on FROM student WHERE school_id = $1 AND ${k} = $2 AND NOT is_deleted ORDER BY id DESC LIMIT 20`, [req.ctx.schoolId, v.replace(k === 'aadhaar' ? /[\s-]/g : /^\s+|\s+$/g, '')]);
  res.json({ found: rows.length > 0, blocks_new_admission: k !== 'sr_no' && rows.some((r) => ['pending', 'active', 'suspended'].includes(r.status_code)), students: rows });
}));

// ---------- one student ----------
async function full(req, db, s) {
  const sections = await F.loadForm(db, scope(req), 'admission', { classId: s.enrollment?.class_id }), v = S.valuesOf(s);
  const { text, auto, name } = await S.display(db, req, sections, v, s.enrollment || {}), see = canSeeAadhaar(req) || req.scope === 'own';
  if (!see) for (const f of sections.flatMap((x) => x.fields).filter((x) => x.field_type === 'aadhaar')) { v[f.field_key] = S.maskAadhaar(v[f.field_key]); text[f.field_key] = S.maskAadhaar(text[f.field_key]); }
  const { rows: history } = await db.query(`SELECT e.session_id, a.name AS session, e.class_id, e.section_id, e.roll_no, e.outcome FROM student_enrollment e JOIN academic_session a ON a.id = e.session_id WHERE e.student_id = $1 ORDER BY a.start_date`, [s.id]);
  const lists = await M.byIds(db, scope(req), history.flatMap((x) => [x.class_id, x.section_id]));
  const { rows: documents } = await db.query('SELECT id, type_id, title, file_name, mime, size_bytes, uploaded_at FROM student_document WHERE student_id = $1 AND NOT is_deleted ORDER BY id', [s.id]);
  const { rows: [due] } = await db.query('SELECT amount::float AS amount, note FROM student_opening_due WHERE student_id = $1', [s.id]);
  const e = s.enrollment, need = s.status_code === 'pending' && e ? await A.missing(db, req, s, sections) : null;
  const receipts = req.ctx.perms.has('fees.view') || req.ctx.perms.has('fees.add') ? await receiptsOf(db, s.id) : null;
  const { rows: [first] } = await db.query('SELECT name FROM academic_session WHERE id = $1', [s.admission_session_id]);
  return { id: s.id, admission_session: first.name, student_code: s.student_code, admission_no: s.admission_no, form_level: s.form_level, missing: need && { fields: need.fields.map((x) => ({ field: x.field, label: x.label, message: x.message })), documents: need.documents }, receipts, sr_no: s.sr_no, status_code: s.status_code, status_reason: s.status_reason, correction_pending: s.status_code === 'pending' && !!s.status_reason, status_on: s.status_on, has_login: !!s.user_id, created_by: s.created_by, verified_by: s.verified_by, verified_at: s.verified_at,
    enrollment: e && { ...e, class: name(e.class_id), section: name(e.section_id), stream: name(e.stream_id), subject_group: name(e.subject_group_id), subjects: e.subject_ids.map(name) },
    values: v, auto, display: text, history: history.map((x) => ({ ...x, class: lists.get(x.class_id)?.name_en, section: lists.get(x.section_id)?.name_en ?? null })), documents, opening_due: due || null };
}
router.get('/students/:id', can('students', 'view'), idParam, h(async (req, res) => res.json(await full(req, DB, await S.getStudent(DB, req, req.id)))));
router.get('/students/:id/print', can('students', 'print'), idParam, h(async (req, res) => {
  const s = await S.getStudent(DB, req, req.id), d = await full(req, DB, s), sections = await F.loadForm(DB, scope(req), 'admission', { classId: s.enrollment?.class_id }), e = d.enrollment || {};
  const row = (a) => `<tr>${a.map(([k, v]) => `<th style="width:20%">${esc(k)}</th><td style="width:30%">${esc(v)}</td>`).join('')}${a.length === 1 ? '<th></th><td></td>' : ''}</tr>`;
  const grid = (list) => { let out = ''; for (let i = 0; i < list.length; i += 2) out += row(list.slice(i, i + 2)); return `<table>${out}</table>`; };
  const html = [grid([['Admission No.', d.admission_no], ['Student ID', d.student_code], ['SR No.', d.sr_no], ['Session of Admission', d.admission_session], ['Session', e.session_name], ['New / Old', e.is_new ? 'New' : 'Old'], ['Class / Section', `${e.class || ''} ${e.section || ''}`], ['Roll No.', e.roll_no], ['Subjects', (e.subjects || []).join(', ')]]),
    ...sections.map((x) => { const list = x.fields.filter((f) => d.display[f.field_key]).map((f) => [f.label_en, d.display[f.field_key]]); return list.length ? `<h2>${esc(x.label_en)}${x.label_hi ? ` / ${esc(x.label_hi)}` : ''}</h2>${grid(list)}` : ''; }),
    '<div class="sign"><span>Student</span><span>Father / Mother / Guardian</span><span>Principal</span></div>'].join('');
  res.type('html').send(page(await schoolHead(req), 'Student Admission Form', `<h2 style="text-align:center">STUDENT ADMISSION FORM</h2>${html}`));
}));

// ---------- admission ----------
router.post('/students', can('students', 'add'), requireOpenSession, body(forms.admission), h(async (req, res) => {
  if (req.body.fee && !req.ctx.perms.has('fees.add')) throw E.forbidden('Permission denied', { need: 'fees.add' });
  res.status(201).json(await tx((db) => A.admit(db, req, req.body)));
}));
// values: only the fields that changed. Class of a verified student: POST /students/:id/change-class
router.put('/students/:id', can('students', 'edit'), requireOpenSession, idParam, body(forms.correction), h(async (req, res) => {
  await tx((db) => A.correct(db, req, req.id, req.body));
  res.json(await full(req, DB, await S.getStudent(DB, req, req.id)));
}));

// Pending admissions retain their seat and duplicate checks while awaiting correction.
for (const action of ['return', 'resubmit']) {
  const returning = action === 'return';
  const schema = returning ? z.object({ reason: z.string().trim().min(3).max(300) }) : z.object({});
  router.post('/students/:id/' + action, can('students', returning ? 'approve' : 'edit'), requireOpenSession, idParam, body(schema), h(async (req, res) => {
    await tx(async (db) => {
      const s = await S.getStudent(db, req, req.id, { lock: true });
      if (s.status_code !== 'pending' || !!s.status_reason === returning) throw E.conflict('Admission stage changed. Refresh the record.');
      await S.setStatus(db, req, s, 'pending', req.body.reason || null);
      await audit(db, req, { action, entity: 'student', entityId: s.id, summary: returning ? 'Returned for correction: ' + req.body.reason : 'Resubmitted for verification' });
    });
    res.json({ ok: true });
  }));
}

router.post('/students/:id/verify', can('students', 'approve'), requireOpenSession, idParam, body(z.object({ sr_no: z.string().trim().regex(/^[A-Za-z0-9/_.-]{1,30}$/).optional() })), h(async (req, res) => {
  const out = await tx(async (db) => {
    const s = await S.getStudent(db, req, req.id, { lock: true });
    if (s.status_code !== 'pending') throw E.conflict('This admission is not waiting for verification');
    if (s.status_reason) throw E.conflict('Resubmit the corrected form before verification');
    if (s.created_by === req.ctx.userId && await getSetting(req.ctx.schoolId, 'students.verify_by_other', db)) throw E.forbidden('Another user must verify this admission. (Can be changed in Settings)');
    const need = await A.missing(db, req, s); // no SR No. before the whole form is there
    if (need.fields.length) throw E.bad(`The full form is not complete: ${need.fields.map((x) => x.label || x.field).join(', ')}`, need.fields);
    if (need.documents.length) throw E.bad(`Documents still to come: ${need.documents.map((x) => x.name_en).join(', ')}`);
    if (req.body.sr_no && (await db.query('SELECT 1 FROM student WHERE school_id = $1 AND sr_no = $2 AND NOT is_deleted', [req.ctx.schoolId, req.body.sr_no])).rowCount) throw E.conflict(`SR No. ${req.body.sr_no} is already used`);
    const sr = req.body.sr_no || await nextNumber(db, req.ctx.schoolId, req.ctx.sessionId, 'sr_no');
    if (req.body.sr_no) await noteUsed(db, req.ctx.schoolId, req.ctx.sessionId, 'sr_no', [sr]);
    await db.query("UPDATE student SET sr_no = $2, form_level = 'full', verified_by = $3, verified_at = now() WHERE id = $1", [s.id, sr, req.ctx.userId]);
    await S.setStatus(db, req, s, 'active', null);
    const login = await getSetting(req.ctx.schoolId, 'students.create_login', db) ? await S.createLogin(db, req, s) : null;
    await audit(db, req, { action: 'verify', entity: 'student', entityId: s.id, summary: `Admission of ${s.name_en} verified, SR No. ${sr}`, newData: { sr_no: sr, login: login?.username } });
    return { id: s.id, student_code: s.student_code, sr_no: sr, status_code: 'active', login };
  });
  res.json(out);
}));
router.post('/students/:id/reject', can('students', 'approve'), requireOpenSession, idParam, body(z.object({ reason: z.string().trim().min(3).max(300) })), h(async (req, res) => {
  await tx(async (db) => {
    const s = await S.getStudent(db, req, req.id, { lock: true });
    if (s.status_code !== 'pending') throw E.conflict('This admission is not waiting for verification');
    if ((await db.query('SELECT 1 FROM fee_receipt WHERE student_id = $1 AND cancelled_at IS NULL LIMIT 1', [s.id])).rowCount) throw E.conflict('Fee was taken from this student. Return it and cancel the receipt first.');
    await S.setStatus(db, req, s, 'rejected', req.body.reason);
    await db.query('UPDATE student_enrollment SET roll_no = NULL WHERE id = $1', [s.enrollment.id]);
    await audit(db, req, { action: 'reject', entity: 'student', entityId: s.id, summary: `Admission of ${s.name_en} rejected: ${req.body.reason}` });
  });
  res.json({ ok: true });
}));
// "Left" comes only from a TC and "passed out" only from promotion, so the registers always agree
router.post('/students/:id/status', can('students', 'approve'), requireOpenSession, idParam, body(z.object({ status: z.enum(['active', 'suspended', 'dropout']), reason: z.string().trim().max(300).optional() })), h(async (req, res) => {
  await tx(async (db) => {
    const s = await S.getStudent(db, req, req.id, { lock: true }), b = req.body;
    if (!['active', 'suspended', 'dropout'].includes(s.status_code)) throw E.conflict(`Not possible: the student is "${s.status_code}"`);
    if (s.status_code === b.status) throw E.bad('The student already has this status');
    if (b.status !== 'active' && !b.reason) throw E.bad('Write the reason');
    if (b.status === 'active' && s.status_code === 'dropout') await S.noTwin(db, req, S.valuesOf(s), s.id);
    await S.setStatus(db, req, s, b.status, b.reason);
    await audit(db, req, { action: 'status_change', entity: 'student', entityId: s.id, summary: `${s.name_en}: ${s.status_code} -> ${b.status}`, oldData: { status: s.status_code }, newData: b });
  });
  res.json({ ok: true });
}));
router.delete('/students/:id', can('students', 'delete'), requireOpenSession, idParam, h(async (req, res) => {
  await tx(async (db) => {
    const s = await S.getStudent(db, req, req.id, { lock: true });
    if (!['pending', 'rejected'].includes(s.status_code)) throw E.conflict('A verified student cannot be deleted. Issue a TC or change the status.');
    if ((await db.query('SELECT 1 FROM fee_receipt WHERE student_id = $1 AND cancelled_at IS NULL LIMIT 1', [s.id])).rowCount) throw E.conflict('Fee was taken from this student. Cancel the receipt first.');
    await db.query('UPDATE student SET is_deleted = true WHERE id = $1', [s.id]);
    await db.query('UPDATE student_enrollment SET roll_no = NULL WHERE student_id = $1', [s.id]);
    await db.query("UPDATE enquiry SET student_id = NULL, status_code = 'interested' WHERE student_id = $1", [s.id]);
    await audit(db, req, { action: 'delete', entity: 'student', entityId: s.id, summary: `Admission of ${s.name_en} (${s.student_code}) deleted`, oldData: s });
  });
  res.json({ ok: true });
}));

// New password / first login for up to 60 students (one class). Passwords are shown only in this answer.
router.post('/students/logins', can('students', 'approve'), requireOpenSession, body(z.object({ student_ids: z.array(id).min(1).max(60) })), h(async (req, res) => {
  const out = await tx(async (db) => {
    const list = [];
    for (const i of [...new Set(req.body.student_ids)].sort((a, b) => a - b)) {
      const s = await S.getStudent(db, req, i, { lock: true });
      if (s.status_code !== 'active') throw E.conflict(`${s.name_en} is not active`);
      const l = await S.createLogin(db, req, s); if (l.error) throw E.conflict(l.error);
      list.push({ id: s.id, name: s.name_en, ...l });
    }
    await audit(db, req, { action: 'login_created', entity: 'student', summary: `Login given to ${list.length} students`, newData: list.map((x) => x.username) });
    return list;
  });
  res.json(out);
}));

// ---------- documents ----------
const KINDS = [['image/jpeg', 'jpg', (b) => b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff], ['image/png', 'png', (b) => b.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]))], ['application/pdf', 'pdf', (b) => b.subarray(0, 5).toString() === '%PDF-']];
router.post('/students/:id/documents', canAny(['students', 'add'], ['students', 'edit']), (req, res, next) => { req.scope = req.ctx.perms.get('students.edit') || req.ctx.perms.get('students.add'); next(); }, requireOpenSession, idParam, upload(20), h(async (req, res) => {
  const type = Number(req.body.type_id), title = String(req.body.title || '').trim().slice(0, 120), buf = req.file.buffer;
  const kind = KINDS.find((k) => k[2](buf)); // looks inside the file, not at its name
  if (!kind) throw E.bad('Only JPG, PNG or PDF files are allowed');
  let saved = null;
  try {
    const out = await tx(async (db) => {
      const s = await S.getStudent(db, req, req.id, { lock: true }), t = await M.mustItem(db, scope(req), 'document_type', type, 'Document type');
      if (t.class_ids.length && !t.class_ids.includes(s.enrollment?.class_id)) throw E.bad(`${t.name_en} is not needed for this class`);
      const f = await fitDocument(buf, kind[0], kind[1], { minKb: t.extra.min_kb, maxKb: t.extra.max_kb ?? 500, name: t.name_en });
      if (t.code === 'other' && !title) throw E.bad('Write the name of the document');
      const rel = path.join(String(req.ctx.schoolId), String(s.id), `${crypto.randomUUID()}.${f.ext}`);
      await fs.mkdir(path.dirname(path.join(cfg.uploadDir, rel)), { recursive: true }); saved = path.join(cfg.uploadDir, rel); await fs.writeFile(saved, f.buf);
      const { rows: [d] } = await db.query(`INSERT INTO student_document (school_id, student_id, type_id, title, file_path, file_name, mime, size_bytes, uploaded_by) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9) RETURNING id, type_id, title, file_name, mime, size_bytes`,
        [req.ctx.schoolId, s.id, t.id, title || null, rel, `${t.code}.${f.ext}`, f.mime, f.buf.length, req.ctx.userId]);
      await audit(db, req, { action: 'document_add', entity: 'student', entityId: s.id, summary: `${t.name_en} of ${s.name_en} attached${f.reduced_from ? `, reduced from ${size(f.reduced_from)} to ${size(f.buf.length)}` : ''}`, newData: d });
      return { ...d, reduced_from: f.reduced_from || null };
    });
    res.status(201).json(out);
  } catch (e) { if (saved) await fs.rm(saved, { force: true }); throw e; }
}));
router.get('/students/:id/documents/:docId', can('students', 'view'), idParam, h(async (req, res) => {
  await S.getStudent(DB, req, req.id);
  const { rows: [d] } = await q('SELECT * FROM student_document WHERE id = $1 AND student_id = $2 AND school_id = $3 AND NOT is_deleted', [Number(req.params.docId) || 0, req.id, req.ctx.schoolId]);
  if (!d) throw E.notFound('Document not found');
  let file; try { file = await fs.readFile(path.join(cfg.uploadDir, d.file_path)); } catch { throw E.notFound('The file is missing on the server'); }
  res.setHeader('Content-Type', d.mime); res.setHeader('Content-Disposition', `inline; filename="${d.file_name}"`); res.setHeader('Cache-Control', 'private, no-store'); res.send(file);
}));
router.delete('/students/:id/documents/:docId', can('students', 'edit'), requireOpenSession, idParam, h(async (req, res) => {
  await tx(async (db) => {
    const s = await S.getStudent(db, req, req.id, { lock: true });
    const { rows: [d] } = await db.query('UPDATE student_document SET is_deleted = true WHERE id = $1 AND student_id = $2 AND NOT is_deleted RETURNING id, file_name', [Number(req.params.docId) || 0, s.id]);
    if (!d) throw E.notFound('Document not found');
    await audit(db, req, { action: 'document_remove', entity: 'student', entityId: s.id, summary: `${d.file_name} of ${s.name_en} removed`, oldData: d });
  });
  res.json({ ok: true });
}));
module.exports = router;
