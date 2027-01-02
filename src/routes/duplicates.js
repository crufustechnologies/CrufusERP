/** Ask for permission to save a form with duplicate data; allow it (the form is saved then) or refuse it */
const router = require('express').Router();
const { z } = require('zod');
const { q, tx } = require('../db');
const { E, h, AppError } = require('../lib/errors');
const { body, query, idParam } = require('../middleware/validate');
const { can, canAny, requireOpenSession } = require('../middleware/auth');
const { audit } = require('../lib/audit');
const { dryRun } = require('../lib/settings');
const A = require('../lib/admission');
const forms = require('../lib/admissionBodies');

const KIND = { admission: { need: 'students.add', check: forms.admission, run: (db, req, r) => A.admit(db, req, r.payload), title: (b) => b.values.name_en }, student_edit: { need: 'students.edit', check: forms.correction, run: (db, req, r) => A.correct(db, req, r.student_id, r.payload), title: (b) => b.values.name_en }, enquiry: { need: 'students.add', check: forms.enquiry, run: (db, req, r) => A.addEnquiry(db, req, r.payload), title: (b) => b.student_name } };

router.post('/duplicate-requests', canAny(['students', 'add'], ['students', 'edit']), requireOpenSession, body(z.object({ kind: z.enum(['admission', 'student_edit', 'enquiry']), student_id: z.number().int().positive().optional(), payload: z.record(z.string(), z.any()), reason: z.string().trim().min(3).max(500) })), h(async (req, res) => {
  const b = req.body, k = KIND[b.kind]; req.scope = req.ctx.perms.get(k.need); if (!req.scope) throw E.forbidden('Permission denied', { need: k.need });
  if (b.kind === 'student_edit' && !b.student_id) throw E.bad('Student is missing');
  const p = k.check.safeParse(b.payload); if (!p.success) throw E.bad('Invalid data', p.error.issues.map((i) => ({ field: i.path.join('.'), message: i.message })));
  const payload = { ...p.data }; delete payload.fee; delete payload.duplicate_reason; // money is taken only after permission
  // Everything else in the form must be right, so that the approval cannot fail on a small mistake
  let matches = null; const row = { payload, student_id: b.student_id };
  try { await dryRun((db) => k.run(db, { ...req, ctx: { ...req.ctx, perms: new Map() }, get: req.get.bind(req), ip: req.ip }, row)); } catch (e) { if (e.code !== 'DUPLICATE_DATA') throw e; matches = e.details.duplicates; }
  if (!matches) throw E.bad('There is no duplicate any more. Save the form normally.');
  await dryRun((db) => k.run(db, { dupAllowed: true, ctx: req.ctx, scope: req.scope, get: req.get.bind(req), ip: req.ip }, { ...row, payload: { ...payload, duplicate_reason: b.reason } }));
  const out = await tx(async (db) => {
    // Serialize submissions for this school before checking existing JSONB forms.
    await db.query("SELECT pg_advisory_xact_lock(hashtext('duplicate_request'), hashtext($1::text))", [req.ctx.schoolId]);
    const { rows: [existing] } = await db.query(`SELECT r.id, r.requested_at, u.full_name AS requested_name
      FROM duplicate_request r LEFT JOIN app_user u ON u.id = r.requested_by
      WHERE r.school_id = $1 AND r.session_id = $2 AND r.kind = $3 AND r.status = 'pending'
        AND r.student_id IS NOT DISTINCT FROM $4 AND r.payload = $5::jsonb
      ORDER BY r.id LIMIT 1`, [req.ctx.schoolId, req.ctx.sessionId, b.kind, b.kind === 'student_edit' ? b.student_id : null, JSON.stringify(payload)]);
    if (existing) return { ...existing, existing: true, status: 'pending' };
    let title = k.title(payload); if (!title && b.student_id) title = (await db.query('SELECT name_en FROM student WHERE id = $1 AND school_id = $2', [b.student_id, req.ctx.schoolId])).rows[0].name_en;
    const { rows: [r] } = await db.query('INSERT INTO duplicate_request (school_id, session_id, kind, student_id, title, payload, matches, reason, requested_by) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9) RETURNING id, title, status', [req.ctx.schoolId, req.ctx.sessionId, b.kind, b.student_id || null, title, JSON.stringify(payload), JSON.stringify(matches), b.reason, req.ctx.userId]);
    await audit(db, req, { action: 'duplicate_request', entity: 'duplicate_request', entityId: r.id, summary: `Permission asked for duplicate data: ${r.title}`, newData: { reason: b.reason, matches } }); return r;
  });
  res.status(out.existing ? 200 : 201).json(out);
}));

// With permission: all. Others: only what they asked for themselves.
router.get('/duplicate-requests', canAny(['duplicates', 'view'], ['duplicates', 'approve'], ['students', 'add'], ['students', 'edit']), query(z.object({ status: z.enum(['pending', 'approved', 'rejected']).optional(), page: z.coerce.number().int().min(1).default(1), limit: z.coerce.number().int().min(1).max(100).default(30) })), h(async (req, res) => {
  const all = req.ctx.perms.has('duplicates.view') || req.ctx.perms.has('duplicates.approve'), p = [req.ctx.schoolId, req.q.status || null, all ? null : req.ctx.userId], w = 'r.school_id = $1 AND ($2::text IS NULL OR r.status = $2) AND ($3::bigint IS NULL OR r.requested_by = $3)';
  const { rows: [{ total }] } = await q(`SELECT count(*)::int AS total FROM duplicate_request r WHERE ${w}`, p);
  const { rows } = await q(`SELECT r.id, r.kind, r.student_id, r.title, r.matches, r.reason, r.status, r.requested_by, r.requested_at, a.full_name AS requested_name, r.decided_at, d.full_name AS decided_name, r.decision_note, r.result_id,
      r.payload -> 'values' AS filled FROM duplicate_request r LEFT JOIN app_user a ON a.id = r.requested_by LEFT JOIN app_user d ON d.id = r.decided_by WHERE ${w} ORDER BY (r.status = 'pending') DESC, r.id DESC LIMIT ${req.q.limit} OFFSET ${(req.q.page - 1) * req.q.limit}`, p);
  const brief = ['name_en', 'father_name', 'mother_name', 'dob', 'mobile', 'aadhaar', 'udise_pen', 'apaar'];
  res.json({ total, page: req.q.page, limit: req.q.limit, can_approve: req.ctx.perms.has('duplicates.approve'), rows: rows.map((r) => ({ ...r, filled: r.filled ? Object.fromEntries(brief.filter((x) => r.filled[x]).map((x) => [x, r.filled[x]])) : null })) });
}));

const open = async (db, req) => { const { rows: [r] } = await db.query('SELECT * FROM duplicate_request WHERE id = $1 AND school_id = $2 FOR UPDATE', [req.id, req.ctx.schoolId]); if (!r) throw E.notFound('Request not found'); if (r.status !== 'pending') throw E.conflict('This request is already decided'); return r; };
router.post('/duplicate-requests/:id/approve', can('duplicates', 'approve'), idParam, body(z.object({ note: z.string().trim().max(500).optional() })), h(async (req, res) => {
  const out = await tx(async (db) => {
    const r = await open(db, req), { rows: [s] } = await db.query('SELECT status, name FROM academic_session WHERE id = $1', [r.session_id]); if (s.status === 'locked') throw E.locked(`Session ${s.name} is locked`);
    // Saved in the name of the person who filled it, so that "another user must verify" stays true
    const as = { dupAllowed: true, scope: 'all', ip: req.ip, get: req.get.bind(req), ctx: { ...req.ctx, userId: r.requested_by, sessionId: r.session_id } };
    let done; try { done = await KIND[r.kind].run(db, as, { ...r, payload: { ...r.payload, duplicate_reason: r.reason } }); } catch (e) { if (e instanceof AppError) throw E.conflict(`The form cannot be saved any more: ${e.message}. Refuse this request and fill the form again.`, e.details); throw e; }
    await db.query("UPDATE duplicate_request SET status = 'approved', decided_by = $2, decided_at = now(), decision_note = $3, result_id = $4, payload = NULL WHERE id = $1", [r.id, req.ctx.userId, req.body.note || null, done.id]);
    await audit(db, req, { action: 'duplicate_approve', entity: 'duplicate_request', entityId: r.id, summary: `Duplicate data allowed: ${r.title}`, newData: { note: req.body.note, result_id: done.id, matches: r.matches } });
    return { id: r.id, kind: r.kind, result_id: done.id, admission_no: done.admission_no };
  });
  res.json(out);
}));
router.post('/duplicate-requests/:id/reject', can('duplicates', 'approve'), idParam, body(z.object({ note: z.string().trim().min(3).max(500) })), h(async (req, res) => {
  await tx(async (db) => { const r = await open(db, req); await db.query("UPDATE duplicate_request SET status = 'rejected', decided_by = $2, decided_at = now(), decision_note = $3, payload = NULL WHERE id = $1", [r.id, req.ctx.userId, req.body.note]); await audit(db, req, { action: 'duplicate_reject', entity: 'duplicate_request', entityId: r.id, summary: `Duplicate data refused: ${r.title}`, newData: { note: req.body.note } }); });
  res.json({ ok: true });
}));
module.exports = router;
