/** Admission enquiry and follow-up. "Convert" = POST /students with enquiry_id. */
const router = require('express').Router();
const { z } = require('zod');
const { q, tx } = require('../db');
const { E, h } = require('../lib/errors');
const { body, query, idParam } = require('../middleware/validate');
const { can, requireOpenSession } = require('../middleware/auth');
const { audit } = require('../lib/audit');
const M = require('../lib/masters');
const { toExcel, sendExcel } = require('../lib/excel');
const { dmy } = require('../lib/print');

const date = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'Use YYYY-MM-DD').nullable().optional();
const { enquiryFields: enquiry, enquiry: newEnquiry } = require('../lib/admissionBodies');
const { addEnquiry } = require('../lib/admission');
// An enquiry has no class teacher yet, so the limited scopes cannot use it
const all = (action) => [can('students', action), (req, res, next) => (req.scope === 'all' ? next() : next(E.forbidden('Permission for all records is needed')))];
async function lists(db, req, b) {
  if (b.class_id) await M.mustItem(db, M.scopeOfReq(req), 'class', b.class_id, 'Class');
  if (b.source_id) await M.mustItem(db, M.scopeOfReq(req), 'enquiry_source', b.source_id, 'Source');
}
// Derive the stage from the linked record for existing and new admissions alike.
const stage = `CASE WHEN st.status_code = 'pending' AND st.status_reason IS NOT NULL THEN 'correction'
  WHEN st.status_code = 'pending' THEN 'verification'
  WHEN st.status_code = 'rejected' THEN 'rejected' ELSE x.status_code END`;
const filters = z.object({ status: z.enum(['new', 'follow_up', 'interested', 'verification', 'correction', 'rejected', 'converted', 'closed']).optional(), class_id: z.coerce.number().int().optional(), q: z.string().trim().optional(), due: z.enum(['true']).optional(),
  page: z.coerce.number().int().min(1).default(1), limit: z.coerce.number().int().min(1).max(200).default(50) });
async function search(req, paged) {
  const f = req.q, p = [req.ctx.schoolId, req.ctx.sessionId, req.ctx.organizationId], w = ['x.school_id = $1', 'x.session_id = $2'], add = (s, v) => { p.push(v); w.push(s.replaceAll('?', `$${p.length}`)); };
  if (f.status) add(stage + ' = ?', f.status); if (f.class_id) add('x.class_id = ?', f.class_id);
  if (f.q) add('(x.student_name ILIKE ? OR x.father_name ILIKE ? OR x.mobile ILIKE ? OR x.enquiry_no ILIKE ?)', `%${f.q}%`);
  if (f.due) w.push(`x.next_follow_up <= (now() AT TIME ZONE 'Asia/Kolkata')::date AND x.status_code NOT IN ('converted','closed')`);
  const { rows: [{ total }] } = await q(`SELECT count(*)::int AS total FROM enquiry x WHERE $3::bigint IS NOT NULL AND ${w.join(' AND ')}`, p);
  const { rows } = await q(`SELECT x.*, ${stage} AS status_code, c.name_en AS class_name, s.name_en AS source_name FROM enquiry x LEFT JOIN student st ON st.id = x.student_id LEFT JOIN LATERAL effective_master($3, $1, 'class', ARRAY[x.class_id]) c ON true
    LEFT JOIN LATERAL effective_master($3, $1, 'enquiry_source', ARRAY[x.source_id]) s ON true WHERE ${w.join(' AND ')} ORDER BY x.id DESC ${paged ? `LIMIT ${f.limit} OFFSET ${(f.page - 1) * f.limit}` : 'LIMIT 20000'}`, p);
  return { total, page: f.page, limit: f.limit, rows };
}
router.get('/enquiries', all('view'), query(filters), h(async (req, res) => res.json(await search(req, true))));
router.get('/enquiries/export', all('export'), query(filters), h(async (req, res) => {
  const { rows } = await search(req, false);
  await audit({ query: q }, req, { action: 'export', entity: 'enquiry', summary: `${rows.length} enquiries exported` });
  sendExcel(res, 'enquiries', await toExcel([{ name: 'Enquiries', columns: ['Enquiry No.', 'Date', "Student's Name", "Father's Name", 'Mobile', 'Class', 'Source', 'Status', 'Next Follow-up', 'Remarks'].map((title) => ({ title })),
    rows: rows.map((r) => [r.enquiry_no, dmy(new Date(r.created_at).toISOString()), r.student_name, r.father_name, r.mobile, r.class_name, r.source_name, r.status_code, dmy(r.next_follow_up), r.remarks]) }]));
}));
router.post('/enquiries', all('add'), requireOpenSession, body(newEnquiry), h(async (req, res) => {
  res.status(201).json(await tx((db) => addEnquiry(db, req, req.body)));
}));
const get = async (db, req, lock = '') => {
  const { rows: [x] } = await db.query(`SELECT * FROM enquiry WHERE id = $1 AND school_id = $2 ${lock}`, [req.id, req.ctx.schoolId]);
  if (!x) throw E.notFound('Enquiry not found'); return x;
};
router.get('/enquiries/:id', all('view'), idParam, h(async (req, res) => {
  const x = await get({ query: q }, req);
  const { rows } = await q('SELECT f.*, u.full_name AS by_name FROM enquiry_follow_up f LEFT JOIN app_user u ON u.id = f.created_by WHERE f.enquiry_id = $1 ORDER BY f.id DESC', [x.id]);
  const { rows: [progress] } = await q(`SELECT ${stage} AS status_code, CASE WHEN st.status_code IN ('pending','rejected') THEN st.status_reason END AS admission_reason
    FROM enquiry x LEFT JOIN student st ON st.id = x.student_id WHERE x.id = $1`, [x.id]);
  res.json({ ...x, ...progress, follow_ups: rows });
}));
router.put('/enquiries/:id', all('edit'), requireOpenSession, idParam, body(enquiry.partial()), h(async (req, res) => {
  const out = await tx(async (db) => {
    const old = await get(db, req, 'FOR UPDATE'), keys = Object.keys(req.body);
    if (old.status_code === 'converted') throw E.conflict('Admission is already done for this enquiry');
    if (!keys.length) throw E.bad('Nothing to save'); await lists(db, req, req.body);
    const { rows: [x] } = await db.query(`UPDATE enquiry SET ${keys.map((k, n) => `${k} = $${n + 2}`).join(', ')} WHERE id = $1 RETURNING *`, [old.id, ...keys.map((k) => req.body[k])]);
    await audit(db, req, { action: 'update', entity: 'enquiry', entityId: x.id, oldData: old, newData: x }); return x;
  });
  res.json(out);
}));
router.post('/enquiries/:id/reopen', all('edit'), requireOpenSession, idParam, h(async (req, res) => {
  await tx(async (db) => {
    const x = await get(db, req, 'FOR UPDATE');
    const result = await db.query(`UPDATE enquiry x SET student_id = NULL, status_code = 'interested'
      FROM student s WHERE x.id = $1 AND x.session_id = $2 AND x.student_id = s.id AND s.status_code = 'rejected'`, [x.id, req.ctx.sessionId]);
    if (!result.rowCount) throw E.conflict('Only a rejected admission can be reopened');
    await audit(db, req, { action: 'reopen', entity: 'enquiry', entityId: x.id, summary: 'Reopened after rejection', oldData: { student_id: x.student_id } });
  });
  res.json({ ok: true });
}));

router.post('/enquiries/:id/follow-ups', all('edit'), requireOpenSession, idParam, body(z.object({ note: z.string().trim().min(1).max(1000), status: z.enum(['follow_up', 'interested', 'closed']), next_follow_up: date })), h(async (req, res) => {
  const out = await tx(async (db) => {
    const x = await get(db, req, 'FOR UPDATE'), b = req.body;
    if (x.status_code === 'converted') throw E.conflict('Admission is already done for this enquiry');
    const next = b.status === 'closed' ? null : b.next_follow_up || null;
    const { rows: [f] } = await db.query('INSERT INTO enquiry_follow_up (enquiry_id, note, status_code, next_follow_up, created_by) VALUES ($1,$2,$3,$4,$5) RETURNING *', [x.id, b.note, b.status, next, req.ctx.userId]);
    await db.query('UPDATE enquiry SET status_code = $2, next_follow_up = $3 WHERE id = $1', [x.id, b.status, next]);
    await audit(db, req, { action: 'follow_up', entity: 'enquiry', entityId: x.id, summary: `Follow-up of ${x.enquiry_no}`, newData: f }); return f;
  });
  res.status(201).json(out);
}));
module.exports = router;
