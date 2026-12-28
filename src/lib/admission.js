/** Saving an admission, a correction and an enquiry. Used by the normal screens and by the approval of a duplicate. */
const { E } = require('./errors');
const { audit } = require('./audit');
const M = require('./masters');
const F = require('./forms');
const S = require('./students');
const D = require('./duplicates');
const { takeFee } = require('./fees');
const { nextNumber } = require('./numbering');

/** b.quick = only the few fields marked for the quick form; the full form is filled later */
async function admit(db, req, b) {
  const scope = M.scopeOfReq(req);
  if (!req.ctx.sessionId) throw E.bad('Create an academic session first');
  if (b.fee) { // sent again after a lost answer: give the same admission back, do not make a second one
    const { rows: [r] } = await db.query('SELECT r.id, r.receipt_no, r.total::float AS total, st.id AS sid, st.student_code, st.admission_no, st.status_code, st.form_level FROM fee_receipt r JOIN student st ON st.id = r.student_id WHERE r.school_id = $1 AND r.request_key = $2', [req.ctx.schoolId, b.fee.request_key]);
    if (r) return { id: r.sid, student_code: r.student_code, admission_no: r.admission_no, status_code: r.status_code, form_level: r.form_level, receipt: { id: r.id, receipt_no: r.receipt_no, total: r.total, repeated: true } };
  }
  await S.mustClassScope(db, req, b.class_id, b.section_id);
  let enq = null;
  if (b.enquiry_id) {
    ({ rows: [enq] } = await db.query('SELECT * FROM enquiry WHERE id = $1 AND school_id = $2 FOR UPDATE', [b.enquiry_id, req.ctx.schoolId]));
    if (!enq) throw E.notFound('Enquiry not found'); if (enq.student_id) throw E.conflict('Admission is already done for this enquiry');
  }
  const place = await S.checkPlacement(db, req, b), all = await F.loadForm(db, scope, 'admission', { classId: place.class_id }), sections = b.quick ? F.quickForm(all) : all;
  const { values: v, errors } = await F.checkValues(db, scope, sections, b.quick ? b.values : { admission_date: F.today(), ...b.values });
  if (errors.length) throw S.invalid(errors);
  if (b.quick) v.admission_date ??= F.today();
  const found = await D.findStudents(db, req, all, v), allowed = D.decide(req, found, b.duplicate_reason);
  const s = await S.insertStudent(db, req, { placement: place, roll_no: b.roll_no, values: v, is_new: b.is_new ?? true, level: b.quick ? 'basic' : 'full', duplicateOk: allowed });
  if (enq) await db.query("UPDATE enquiry SET status_code = 'converted', student_id = $2, next_follow_up = NULL WHERE id = $1", [enq.id, s.id]);
  await audit(db, req, { action: 'create', entity: 'student', entityId: s.id, summary: `${b.quick ? 'Quick admission' : 'Admission'} of ${s.name_en} (${s.admission_no})${b.quick ? ', full form still to be filled' : ', waiting for verification'}${allowed ? `. Duplicate allowed: ${b.duplicate_reason}` : ''}`, newData: s });
  const receipt = b.fee ? await takeFee(db, req, s, b.fee) : null;
  return { id: s.id, student_code: s.student_code, admission_no: s.admission_no, status_code: s.status_code, form_level: s.form_level, roll_no: s.enrollment.roll_no, enrollment: s.enrollment, receipt };
}

/** What the full form still needs before an SR No. can be given */
async function missing(db, req, s, sections) {
  const scope = M.scopeOfReq(req); sections ||= await F.loadForm(db, scope, 'admission', { classId: s.enrollment.class_id });
  const { errors } = await F.checkValues(db, scope, sections, {}, { previous: S.valuesOf(s) });
  const need = (await M.list(db, scope, 'document_type', { active: true, class_id: s.enrollment.class_id })).filter((d) => d.extra.required);
  const { rows } = need.length ? await db.query('SELECT DISTINCT type_id FROM student_document WHERE student_id = $1 AND NOT is_deleted', [s.id]) : { rows: [] };
  return { fields: errors, documents: need.filter((d) => !rows.some((r) => r.type_id === d.id)).map((d) => ({ id: d.id, name_en: d.name_en, name_hi: d.name_hi })) };
}

/** values: only the fields that changed */
async function correct(db, req, id, b) {
  const scope = M.scopeOfReq(req), s = await S.getStudent(db, req, id, { lock: true }), e = s.enrollment, oldValues = S.valuesOf(s);
  if (!['pending', 'active', 'suspended'].includes(s.status_code)) throw E.conflict('This student has left. The record is closed.');
  if (!e || e.session_id !== req.ctx.sessionId) throw E.conflict('This student is not in the selected session');
  if (b.class_id && b.class_id !== e.class_id && s.status_code !== 'pending') throw E.bad('Use "Change class" for a verified student');
  const place = await S.checkPlacement(db, req, b, e);
  await S.mustClassScope(db, req, place.class_id, place.section_id);
  const sections = await F.loadForm(db, scope, 'admission', { classId: place.class_id });
  // Old imported records may miss something; do not stop a small correction because of that
  const { values: v, errors } = await F.checkValues(db, scope, sections, b.values || {}, { previous: oldValues, strict: false });
  for (const f of sections.flatMap((x) => x.fields)) if (f.is_required && Object.hasOwn(b.values || {}, f.field_key) && F.empty(v[f.field_key]) && !F.empty(oldValues[f.field_key])) errors.push({ field: f.field_key, label: f.label_en, message: 'required' });
  if (errors.length) throw S.invalid(errors);
  const found = await D.findStudents(db, req, sections, v, { exceptId: s.id, old: oldValues }), allowed = D.decide(req, found, b.duplicate_reason);
  const { cols, data } = S.splitValues(v), k = Object.keys(cols);
  await db.query(`UPDATE student SET data = $2, duplicate_ok = duplicate_ok OR $3, ${k.map((c, n) => `${c} = $${n + 4}`).join(', ')} WHERE id = $1`, [s.id, JSON.stringify(data), allowed, ...k.map((c) => cols[c])]);
  const moved = place.class_id !== e.class_id || place.section_id !== e.section_id;
  const roll = moved || (b.roll_no !== undefined && b.roll_no !== e.roll_no) ? await S.rollNo(db, e.session_id, place, b.roll_no, e.id) : e.roll_no;
  await db.query('UPDATE student_enrollment SET class_id=$2, section_id=$3, stream_id=$4, subject_group_id=$5, subject_ids=$6, roll_no=$7, is_new=$8 WHERE id=$1', [e.id, place.class_id, place.section_id, place.stream_id, place.subject_group_id, place.subject_ids, roll, b.is_new ?? e.is_new]);
  if (s.form_level === 'basic' && !(await F.checkValues(db, scope, sections, {}, { previous: v })).errors.length) await db.query("UPDATE student SET form_level = 'full' WHERE id = $1", [s.id]);
  const diff = (a, x) => Object.fromEntries(Object.keys(a).filter((n) => JSON.stringify(a[n] ?? null) !== JSON.stringify(x[n] ?? null)).map((n) => [n, a[n] ?? null]));
  await audit(db, req, { action: 'update', entity: 'student', entityId: s.id, summary: `${s.name_en} (${s.student_code}) changed${allowed ? `. Duplicate allowed: ${b.duplicate_reason}` : ''}`,
    oldData: diff({ ...v, ...oldValues, ...Object.fromEntries(Object.keys(place).map((n) => [n, e[n]])), roll_no: e.roll_no, is_new: e.is_new }, { ...v, ...place, roll_no: roll, is_new: b.is_new ?? e.is_new }),
    newData: diff({ ...Object.fromEntries(Object.keys(oldValues).map((n) => [n, null])), ...v, ...place, roll_no: roll, is_new: b.is_new ?? e.is_new }, { ...oldValues, ...e }) });
  return { id: s.id };
}

async function addEnquiry(db, req, b) {
  if (b.class_id) await M.mustItem(db, M.scopeOfReq(req), 'class', b.class_id, 'Class');
  if (b.source_id) await M.mustItem(db, M.scopeOfReq(req), 'enquiry_source', b.source_id, 'Source');
  const allowed = D.decide(req, await D.findEnquiries(db, req, b), b.duplicate_reason), no = await nextNumber(db, req.ctx.schoolId, req.ctx.sessionId, 'enquiry_no');
  const { rows: [x] } = await db.query(`INSERT INTO enquiry (school_id, session_id, enquiry_no, student_name, father_name, mobile, class_id, source_id, next_follow_up, remarks, created_by) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11) RETURNING *`,
    [req.ctx.schoolId, req.ctx.sessionId, no, b.student_name, b.father_name, b.mobile, b.class_id, b.source_id, b.next_follow_up, b.remarks, req.ctx.userId]);
  await audit(db, req, { action: 'create', entity: 'enquiry', entityId: x.id, summary: `Enquiry ${no}: ${x.student_name}${allowed ? `. Duplicate allowed: ${b.duplicate_reason}` : ''}`, newData: x });
  return x;
}
module.exports = { admit, correct, missing, addEnquiry };
