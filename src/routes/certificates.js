/** Certificates: templates written by the school, issue, reprint. TC has its own rules in tc.js */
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
const { page, schoolHead, dmy } = require('../lib/print');
const DB = { query: q };

async function known(db, req) { // names that may be used in { }
  const fields = (await F.loadForm(db, M.scopeOfReq(req), 'admission', { all: true })).flatMap((s) => s.fields);
  return Object.fromEntries([...['student_name', 'student_name_hi', 'student_id', 'sr_no', 'class', 'section', 'class_section', 'roll_no', 'session', 'dob', 'dob_words', 'religion_category', 'subjects', 'school_name', 'school_name_hi', 'school_udise', 'affiliation_no', 'principal_name', ...C.EXTRA_KEYS].map((k) => [k, k.replace(/_/g, ' ')]), ...fields.map((f) => [f.field_key, f.label_en])]);
}
router.get('/certificate-templates', can('certificates', 'view'), h(async (req, res) => {
  const { rows } = await q('SELECT code, name_en, name_hi, body_html, is_active, true AS is_changed FROM certificate_template WHERE school_id = $1 ORDER BY name_en', [req.ctx.schoolId]);
  const ready = Object.entries(C.DEFAULTS).filter(([c]) => !rows.some((r) => r.code === c)).map(([code, t]) => ({ code, ...t, is_active: true, is_changed: false }));
  res.json({ templates: [...ready, ...rows], placeholders: await known(DB, req) });
}));
const tpl = z.object({ name_en: z.string().trim().min(2).max(100), name_hi: z.string().trim().max(100).nullable().optional(), body_html: z.string().min(10).max(50000), is_active: z.boolean().default(true) });
router.put('/certificate-templates/:code', can('certificates', 'edit'), body(tpl), h(async (req, res) => {
  const code = req.params.code; if (!/^[a-z0-9_]{2,40}$/.test(code)) throw E.bad('Code: small letters, numbers and _ only');
  const out = await tx(async (db) => {
    const wrong = C.unknown(req.body.body_html, await known(db, req)); if (wrong.length) throw E.bad(`Unknown name in { }: ${wrong.join(', ')}`, { unknown: wrong });
    if (code === 'tc' && !req.body.is_active) throw E.bad('The TC format cannot be switched off');
    const { rows: [old] } = await db.query('SELECT * FROM certificate_template WHERE school_id = $1 AND code = $2', [req.ctx.schoolId, code]);
    const { rows: [t] } = await db.query(`INSERT INTO certificate_template (school_id, code, name_en, name_hi, body_html, is_active, updated_by) VALUES ($1,$2,$3,$4,$5,$6,$7)
      ON CONFLICT (school_id, code) DO UPDATE SET name_en=EXCLUDED.name_en, name_hi=EXCLUDED.name_hi, body_html=EXCLUDED.body_html, is_active=EXCLUDED.is_active, updated_by=EXCLUDED.updated_by, updated_at=now() RETURNING code, name_en, name_hi, body_html, is_active`,
      [req.ctx.schoolId, code, req.body.name_en, req.body.name_hi, C.clean(req.body.body_html), req.body.is_active, req.ctx.userId]);
    await audit(db, req, { action: old ? 'update' : 'create', entity: 'certificate_template', entityId: code, summary: `Certificate format "${t.name_en}" saved`, oldData: old, newData: t });
    return t;
  });
  res.json(out);
}));
router.delete('/certificate-templates/:code', can('certificates', 'delete'), h(async (req, res) => { // a ready-made one goes back to its first text
  await tx(async (db) => {
    const { rows: [old] } = await db.query('DELETE FROM certificate_template WHERE school_id = $1 AND code = $2 RETURNING *', [req.ctx.schoolId, req.params.code]);
    if (!old) throw E.notFound('Certificate format not found');
    await audit(db, req, { action: 'delete', entity: 'certificate_template', entityId: old.code, summary: `Certificate format "${old.name_en}" deleted`, oldData: old });
  });
  res.json({ ok: true });
}));

const issueBody = z.object({ student_id: z.number().int().positive(), template_code: z.string(), issue_date: z.string().refine(F.validDate, 'Use YYYY-MM-DD').optional(), remarks: z.string().trim().max(500).optional() });
async function build(db, req, no) {
  const b = req.body; if (b.template_code === 'tc') throw E.bad('Use the TC screen for a TC');
  const t = await C.getTemplate(db, req.ctx.schoolId, b.template_code); if (!t.is_active) throw E.conflict('This certificate is switched off');
  const s = await S.getStudent(db, req, b.student_id); if (['pending', 'rejected'].includes(s.status_code)) throw E.conflict('The admission is not verified yet');
  if (b.template_code === 'study' && s.status_code !== 'active') throw E.conflict('A study certificate is only for a student who is studying now');
  const date = b.issue_date || F.today(), data = await C.placeholders(db, req, s, { certificate_no: no, issue_date: dmy(date), remarks: b.remarks || '' });
  return { t, s, date, data, html: C.fill(t.body_html, data) };
}
router.post('/certificates/preview', can('certificates', 'add'), body(issueBody), h(async (req, res) => { const r = await build(DB, req, 'PREVIEW'); res.type('html').send(page(await schoolHead(req), r.t.name_en, r.html)); }));
router.post('/certificates', can('certificates', 'add'), requireOpenSession, body(issueBody), h(async (req, res) => {
  const out = await tx(async (db) => {
    const no = await nextNumber(db, req.ctx.schoolId, req.ctx.sessionId, 'certificate_no'), r = await build(db, req, no);
    const { rows: [c] } = await db.query(`INSERT INTO certificate_issue (school_id, session_id, student_id, template_code, name_en, certificate_no, issue_date, snapshot, body_html, issued_by) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10) RETURNING id, certificate_no, name_en, issue_date, student_id`,
      [req.ctx.schoolId, req.ctx.sessionId, r.s.id, r.t.code, r.t.name_en, no, r.date, JSON.stringify(maskAll(r.data)), r.html, req.ctx.userId]);
    await audit(db, req, { action: 'create', entity: 'certificate', entityId: c.id, summary: `${r.t.name_en} ${no} given to ${r.s.name_en}` }); return c;
  });
  res.status(201).json(out);
}));
const maskAll = (d) => Object.fromEntries(Object.entries(d).map(([k, v]) => [k, /aadhaar/.test(k) ? S.maskAadhaar(v) : v]));
router.get('/certificates', can('certificates', 'view'), query(z.object({ student_id: z.coerce.number().int().optional(), template_code: z.string().optional(), page: z.coerce.number().int().min(1).default(1), limit: z.coerce.number().int().min(1).max(200).default(50) })), h(async (req, res) => {
  const f = req.q, p = [req.ctx.schoolId, f.student_id ?? null, f.template_code ?? null], w = 'c.school_id = $1 AND ($2::bigint IS NULL OR c.student_id = $2) AND ($3::text IS NULL OR c.template_code = $3)';
  const { rows: [{ total }] } = await q(`SELECT count(*)::int AS total FROM certificate_issue c WHERE ${w}`, p);
  const { rows } = await q(`SELECT c.id, c.certificate_no, c.name_en, c.template_code, c.issue_date, c.print_count, c.student_id, s.name_en AS student_name, s.student_code, u.full_name AS issued_by FROM certificate_issue c JOIN student s ON s.id = c.student_id LEFT JOIN app_user u ON u.id = c.issued_by WHERE ${w} ORDER BY c.id DESC LIMIT ${f.limit} OFFSET ${(f.page - 1) * f.limit}`, p);
  res.json({ total, page: f.page, limit: f.limit, rows });
}));
router.get('/certificates/:id/print', can('certificates', 'print'), idParam, h(async (req, res) => {
  const { rows: [c] } = await q('UPDATE certificate_issue SET print_count = print_count + 1 WHERE id = $1 AND school_id = $2 RETURNING *', [req.id, req.ctx.schoolId]);
  if (!c) throw E.notFound('Certificate not found');
  res.type('html').send(page(await schoolHead(req), c.name_en, `${c.print_count > 1 ? '<p style="text-align:right"><b>DUPLICATE COPY</b></p>' : ''}${c.body_html}`));
}));
module.exports = router;
module.exports.maskAll = maskAll;
