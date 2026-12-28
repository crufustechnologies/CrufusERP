/** Scholar Register (SR) and Transfer Certificate. A TC closes the student's record and rights at once. */
const router = require('express').Router();
const { z } = require('zod');
const { q, tx } = require('../db');
const { E, h } = require('../lib/errors');
const { body, query, idParam } = require('../middleware/validate');
const { can, requireOpenSession } = require('../middleware/auth');
const { audit } = require('../lib/audit');
const C = require('../lib/certificates');
const S = require('../lib/students');
const F = require('../lib/forms');
const M = require('../lib/masters');
const { nextNumber } = require('../lib/numbering');
const { toExcel, sendExcel } = require('../lib/excel');
const { page, schoolHead, sendTable, dmy } = require('../lib/print');
const DB = { query: q };

/** Shared with the Excel import of old students */
async function issueTc(db, req, s, b) {
  const scope = M.scopeOfReq(req), issue = b.issue_date || F.today(), leaving = b.leaving_date || issue;
  if (leaving > issue) throw E.bad('Leaving date cannot be after the TC date');
  if (issue > F.today()) throw E.bad('TC date cannot be in the future');
  if (s.admission_date && leaving < s.admission_date) throw E.bad('Leaving date is before the admission date');
  const reason = b.reason_id ? await M.mustItem(db, scope, 'tc_reason', b.reason_id, 'Reason') : null, conduct = b.conduct_id ? await M.mustItem(db, scope, 'conduct', b.conduct_id, 'Conduct') : null;
  if (b.tc_no && (await db.query('SELECT 1 FROM tc_record WHERE school_id = $1 AND tc_no = $2', [req.ctx.schoolId, b.tc_no])).rowCount) throw E.conflict(`TC No. ${b.tc_no} is already used`);
  const no = b.tc_no || await nextNumber(db, req.ctx.schoolId, req.ctx.sessionId, 'tc_no'), t = await C.getTemplate(db, req.ctx.schoolId, 'tc');
  const data = await C.placeholders(db, req, s, { certificate_no: no, issue_date: dmy(issue), leaving_date: dmy(leaving), reason: reason?.name_en || '', conduct: conduct?.name_en || '', remarks: b.remarks || '' });
  const { rows: [r] } = await db.query(
    `INSERT INTO tc_record (school_id, session_id, student_id, tc_no, issue_date, leaving_date, reason_id, conduct_id, remarks, previous_status, snapshot, body_html, issued_by) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13) RETURNING id, tc_no, issue_date, leaving_date, student_id`,
    [req.ctx.schoolId, req.ctx.sessionId, s.id, no, issue, leaving, reason?.id, conduct?.id, b.remarks, s.status_code, JSON.stringify(require('./certificates').maskAll(data)), C.fill(t.body_html, data), req.ctx.userId]);
  await db.query("UPDATE student_enrollment SET outcome = 'left' WHERE student_id = $1 AND session_id = $2 AND outcome IS NULL", [s.id, req.ctx.sessionId]);
  await S.setStatus(db, req, s, 'left', reason?.name_en || 'TC issued', leaving);
  return r;
}
const date = z.string().refine(F.validDate, 'Use YYYY-MM-DD').optional();
router.post('/tc', can('sr_tc', 'add'), requireOpenSession, body(z.object({ student_id: z.number().int().positive(), issue_date: date, leaving_date: date, reason_id: z.number().int().positive(), conduct_id: z.number().int().positive().optional(), remarks: z.string().trim().max(500).optional(),
  ignore_dues: z.boolean().default(false) })), h(async (req, res) => {
  const out = await tx(async (db) => {
    const s = await S.getStudent(db, req, req.body.student_id, { lock: true });
    if (!['active', 'suspended', 'dropout', 'passed_out'].includes(s.status_code)) throw E.conflict(s.status_code === 'left' ? 'TC is already issued to this student' : 'The admission is not verified yet');
    const { rows: [due] } = await db.query('SELECT amount::float AS amount FROM student_opening_due WHERE student_id = $1 AND amount > 0', [s.id]);
    if (due && !req.body.ignore_dues) throw E.conflict(`Old dues of ₹${due.amount} are pending`, { amount: due.amount });
    const r = await issueTc(db, req, s, req.body);
    await audit(db, req, { action: 'tc_issue', entity: 'student', entityId: s.id, summary: `TC ${r.tc_no} issued to ${s.name_en} (SR ${s.sr_no})${due ? ', dues ignored' : ''}`, newData: r });
    return r;
  });
  res.status(201).json(out);
}));
router.get('/tc', can('sr_tc', 'view'), query(z.object({ q: z.string().trim().optional(), page: z.coerce.number().int().min(1).default(1), limit: z.coerce.number().int().min(1).max(200).default(50) })), h(async (req, res) => {
  const p = [req.ctx.schoolId, req.q.q ? `%${req.q.q}%` : null], w = 't.school_id = $1 AND ($2::text IS NULL OR s.name_en ILIKE $2 OR t.tc_no ILIKE $2 OR s.sr_no ILIKE $2)';
  const { rows: [{ total }] } = await q(`SELECT count(*)::int AS total FROM tc_record t JOIN student s ON s.id = t.student_id WHERE ${w}`, p);
  const { rows } = await q(`SELECT t.id, t.tc_no, t.issue_date, t.leaving_date, t.print_count, t.cancelled_at, t.cancel_reason, s.id AS student_id, s.sr_no, s.student_code, s.name_en, s.father_name, t.snapshot ->> 'class_section' AS class FROM tc_record t JOIN student s ON s.id = t.student_id WHERE ${w} ORDER BY t.id DESC LIMIT ${req.q.limit} OFFSET ${(req.q.page - 1) * req.q.limit}`, p);
  res.json({ total, page: req.q.page, limit: req.q.limit, rows });
}));
router.get('/tc/:id/print', can('sr_tc', 'print'), idParam, h(async (req, res) => {
  const { rows: [t] } = await q('UPDATE tc_record SET print_count = print_count + 1 WHERE id = $1 AND school_id = $2 AND cancelled_at IS NULL RETURNING *', [req.id, req.ctx.schoolId]);
  if (!t) throw E.notFound('TC not found or cancelled');
  res.type('html').send(page(await schoolHead(req), `TC ${t.tc_no}`, `${t.print_count > 1 ? '<p style="text-align:right"><b>DUPLICATE COPY</b></p>' : ''}${t.body_html}`));
}));
router.post('/tc/:id/cancel', can('sr_tc', 'delete'), requireOpenSession, idParam, body(z.object({ reason: z.string().trim().min(3).max(300) })), h(async (req, res) => {
  await tx(async (db) => {
    const { rows: [t] } = await db.query('SELECT * FROM tc_record WHERE id = $1 AND school_id = $2 AND cancelled_at IS NULL FOR UPDATE', [req.id, req.ctx.schoolId]);
    if (!t) throw E.notFound('TC not found or already cancelled');
    if (t.session_id !== req.ctx.sessionId) throw E.conflict('This TC belongs to another session. Select that session first.');
    const s = await S.getStudent(db, req, t.student_id, { lock: true });
    if (['active', 'suspended'].includes(t.previous_status)) await S.noTwin(db, req, S.valuesOf(s), s.id);
    await db.query('UPDATE tc_record SET cancelled_at = now(), cancelled_by = $2, cancel_reason = $3 WHERE id = $1', [t.id, req.ctx.userId, req.body.reason]);
    await db.query("UPDATE student_enrollment SET outcome = NULL WHERE student_id = $1 AND session_id = $2 AND outcome = 'left'", [s.id, t.session_id]);
    await S.setStatus(db, req, s, t.previous_status, null);
    await audit(db, req, { action: 'tc_cancel', entity: 'student', entityId: s.id, summary: `TC ${t.tc_no} of ${s.name_en} cancelled: ${req.body.reason}` });
  });
  res.json({ ok: true });
}));

// ----- Scholar Register: every student who ever got an SR number, over all sessions -----
const srQuery = query(z.object({ q: z.string().trim().optional(), page: z.coerce.number().int().min(1).default(1), limit: z.coerce.number().int().min(1).max(200).default(50) }));
const SR = ['SR No.', "Student's Name", "Father's Name", "Mother's Name", 'Date of Birth', 'Admission Date', 'Class History', 'Status', 'TC No.', 'TC Date'].map((title) => ({ title }));
async function register(req, paged) {
  const p = [req.ctx.schoolId, req.q.q ? `%${req.q.q}%` : null], w = 's.school_id = $1 AND s.sr_no IS NOT NULL AND NOT s.is_deleted AND ($2::text IS NULL OR s.sr_no ILIKE $2 OR s.name_en ILIKE $2 OR s.father_name ILIKE $2)';
  const { rows: [{ total }] } = await q(`SELECT count(*)::int AS total FROM student s WHERE ${w}`, p);
  const { rows } = await q(
    `SELECT s.id, s.sr_no, s.student_code, s.name_en, s.father_name, s.mother_name, s.dob, s.admission_date, s.status_code, t.tc_no, t.issue_date AS tc_date,
       (SELECT json_agg(json_build_object('session', a.name, 'class_id', e.class_id, 'outcome', e.outcome) ORDER BY a.start_date) FROM student_enrollment e JOIN academic_session a ON a.id = e.session_id WHERE e.student_id = s.id) AS classes
     FROM student s LEFT JOIN tc_record t ON t.student_id = s.id AND t.cancelled_at IS NULL WHERE ${w}
     ORDER BY (substring(s.sr_no from '\\d+'))::numeric NULLS LAST, s.sr_no ${paged ? `LIMIT ${req.q.limit} OFFSET ${(req.q.page - 1) * req.q.limit}` : 'LIMIT 50000'}`, p);
  const names = await M.byIds(DB, M.scopeOfReq(req), rows.flatMap((r) => (r.classes || []).map((c) => c.class_id)));
  for (const r of rows) r.classes = (r.classes || []).map((c) => ({ ...c, class: names.get(c.class_id)?.name_en }));
  return { total, rows };
}
const srRow = (r) => [r.sr_no, r.name_en, r.father_name, r.mother_name, dmy(r.dob), dmy(r.admission_date), r.classes.map((c) => `${c.session}: ${c.class}`).join('; '), r.status_code, r.tc_no, dmy(r.tc_date)];
router.get('/sr-register', can('sr_tc', 'view'), srQuery, h(async (req, res) => res.json({ ...(await register(req, true)), page: req.q.page, limit: req.q.limit })));
router.get('/sr-register/export', can('sr_tc', 'export'), srQuery, h(async (req, res) => {
  const { rows } = await register(req, false); await audit(DB, req, { action: 'export', entity: 'sr_register', summary: `${rows.length} SR rows exported` });
  sendExcel(res, 'sr_register', await toExcel([{ name: 'SR Register', columns: SR, rows: rows.map(srRow) }]));
}));
router.get('/sr-register/print', can('sr_tc', 'print'), srQuery, h(async (req, res) => { const { rows } = await register(req, false); await sendTable(req, res, 'Scholar Register', SR, rows.map(srRow)); }));
module.exports = router;
module.exports.issueTc = issueTc;
