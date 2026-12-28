/** Promotion / detention / pass-out of a class to the next session, undo, and class change inside a session (demotion) */
const router = require('express').Router();
const { z } = require('zod');
const { q, tx } = require('../db');
const { E, h } = require('../lib/errors');
const { body, idParam } = require('../middleware/validate');
const { can, requireOpenSession } = require('../middleware/auth');
const { audit } = require('../lib/audit');
const { dryRun } = require('../lib/settings');
const M = require('../lib/masters');
const S = require('../lib/students');
const { bumpPermVersion } = require('../lib/permissions');

const id = z.number().int().positive(), action = z.enum(['promote', 'detain', 'pass_out', 'skip']);
const promo = z.object({ to_session_id: id, class_id: id, section_id: id.nullable().optional(), to_class_id: id.optional(), to_section_id: id.nullable().optional(), keep_roll_no: z.boolean().default(false),
  default_action: action.exclude(['skip']).optional(), exceptions: z.array(z.object({ student_id: id, action, to_class_id: id.optional(), to_section_id: id.nullable().optional() })).max(1000).default([]) });
const all = (a) => [can('promotion', a), (req, res, next) => (req.scope === 'all' ? next() : next(E.forbidden('Permission for all records is needed')))];

async function run(db, req) {
  const b = req.body, scope = M.scopeOfReq(req), from = req.ctx.sessionId;
  if (!from) throw E.bad('Select the session to promote from');
  const { rows: ses } = await db.query('SELECT * FROM academic_session WHERE school_id = $1 AND id = ANY($2::bigint[])', [req.ctx.schoolId, [from, b.to_session_id]]);
  const a = ses.find((s) => s.id === from), t = ses.find((s) => s.id === b.to_session_id);
  if (!t) throw E.bad('Session to promote to was not found'); if (t.start_date <= a.start_date) throw E.bad('The new session must be after the present one'); if (t.status === 'locked') throw E.locked('The new session is locked');
  await db.query('SELECT pg_advisory_xact_lock(hashtextextended($1, 0))', [`promo:${req.ctx.schoolId}`]);
  const cls = await M.mustItem(db, scope, 'class', b.class_id, 'Class');
  const next = (await M.list(db, scope, 'class', { active: true })).find((c) => c.sort_order > cls.sort_order), def = b.default_action || (next ? 'promote' : 'pass_out');
  const { rows } = await db.query(
    `SELECT st.*, row_to_json(e) AS enrollment, EXISTS (SELECT 1 FROM student_enrollment n WHERE n.student_id = st.id AND n.session_id = $4) AS already
     FROM student st JOIN student_enrollment e ON e.student_id = st.id AND e.session_id = $2 WHERE st.school_id = $1 AND e.class_id = $3 AND ($5::bigint IS NULL OR e.section_id = $5) AND NOT st.is_deleted AND e.outcome IS NULL
     ORDER BY e.section_id NULLS FIRST, e.roll_no, st.id FOR UPDATE OF st, e`, [req.ctx.schoolId, from, cls.id, t.id, b.section_id || null]);
  const stray = b.exceptions.filter((x) => !rows.some((r) => r.id === x.student_id)); if (stray.length) throw E.bad('Some selected students are not in this class', { student_ids: stray.map((x) => x.student_id) });
  const { rows: [batch] } = await db.query(`INSERT INTO promotion_batch (school_id, from_session_id, to_session_id, class_id, section_id, counts, created_by) VALUES ($1,$2,$3,$4,$5,'{}',$6) RETURNING id`, [req.ctx.schoolId, from, t.id, cls.id, b.section_id || null, req.ctx.userId]);
  const cache = new Map(), item = async (type, i) => { if (!cache.has(i)) cache.set(i, await M.mustItem(db, scope, type, i, type === 'class' ? 'New class' : 'New section')); return cache.get(i); };
  const list = [], counts = { promoted: 0, detained: 0, passed_out: 0, skipped: 0 };
  for (const s of rows) {
    const x = b.exceptions.find((y) => y.student_id === s.id) || {}, act = x.action || def, e = s.enrollment, line = { student_id: s.id, student_code: s.student_code, name: s.name_en, roll_no: e.roll_no };
    const skip = act === 'skip' ? 'not selected' : s.already ? 'already in the new session' : s.status_code !== 'active' ? `status is ${s.status_code}` : null;
    if (skip) { counts.skipped++; list.push({ ...line, action: 'skip', reason: skip }); continue; }
    if (act === 'pass_out') {
      await db.query("UPDATE student_enrollment SET outcome = 'passed_out', outcome_batch_id = $2 WHERE id = $1", [e.id, batch.id]); await S.setStatus(db, req, s, 'passed_out', `Passed ${cls.name_en}`);
      counts.passed_out++; list.push({ ...line, action: act }); continue;
    }
    const toClass = act === 'detain' ? cls.id : x.to_class_id || b.to_class_id || next?.id; if (!toClass) throw E.bad(`There is no class after ${cls.name_en}. Choose the new class or "pass out".`);
    const c = await item('class', toClass); if (act === 'promote' && c.sort_order <= cls.sort_order) throw E.bad(`${c.name_en} is not above ${cls.name_en}`);
    let sec = x.to_section_id !== undefined ? x.to_section_id : b.to_section_id !== undefined ? b.to_section_id : e.section_id;
    if (sec) { const si = await item('section', sec); if (si.class_ids.length && !si.class_ids.includes(c.id)) { if (x.to_section_id || b.to_section_id) throw E.bad(`Section ${si.name_en} is not for ${c.name_en}`); sec = null; } }
    // Subjects stay the same only for the same class; otherwise they are chosen again
    const p = { class_id: c.id, section_id: sec, stream_id: e.stream_id, subject_group_id: act === 'detain' ? e.subject_group_id : null, subject_ids: act === 'detain' ? e.subject_ids : [] };
    if (p.stream_id) { const m = (await M.byIds(db, scope, [p.stream_id])).get(p.stream_id); if (m.class_ids.length && !m.class_ids.includes(c.id)) p.stream_id = null; }
    const taken = b.keep_roll_no && e.roll_no && (await db.query('SELECT 1 FROM student_enrollment WHERE session_id = $1 AND class_id = $2 AND section_id IS NOT DISTINCT FROM $3::bigint AND roll_no = $4', [t.id, c.id, sec, e.roll_no])).rowCount;
    const roll = await S.rollNo(db, t.id, p, b.keep_roll_no && !taken ? e.roll_no : null);
    await db.query(`INSERT INTO student_enrollment (school_id, student_id, session_id, class_id, section_id, stream_id, subject_group_id, subject_ids, roll_no, promotion_batch_id) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10)`, [req.ctx.schoolId, s.id, t.id, c.id, sec, p.stream_id, p.subject_group_id, p.subject_ids, roll, batch.id]);
    const outcome = act === 'detain' ? 'detained' : 'promoted';
    await db.query('UPDATE student_enrollment SET outcome = $2, outcome_batch_id = $3 WHERE id = $1', [e.id, outcome, batch.id]);
    counts[outcome]++; list.push({ ...line, action: act, to_class: c.name_en, to_section_id: sec, new_roll_no: roll });
  }
  await db.query('UPDATE promotion_batch SET counts = $2 WHERE id = $1', [batch.id, JSON.stringify(counts)]);
  return { batch_id: batch.id, from_session: a.name, to_session: t.name, class: cls.name_en, counts, students: list };
}
router.post('/promotions/preview', all('add'), requireOpenSession, body(promo), h(async (req, res) => { const { batch_id, ...r } = await dryRun((db) => run(db, req)); res.json(r); }));
router.post('/promotions', all('add'), requireOpenSession, body(promo), h(async (req, res) => {
  const out = await tx(async (db) => {
    const r = await run(db, req); if (r.counts.promoted + r.counts.detained + r.counts.passed_out === 0) throw E.bad('No student to promote', { students: r.students });
    await audit(db, req, { action: 'promote', entity: 'promotion_batch', entityId: r.batch_id, summary: `${r.class}: ${r.from_session} -> ${r.to_session}`, newData: r.counts }); return r;
  });
  res.status(201).json(out);
}));
router.get('/promotions', all('view'), h(async (req, res) => {
  const { rows } = await q(`SELECT b.id, f.name AS from_session, t.name AS to_session, b.class_id, b.section_id, b.counts, b.created_at, u.full_name AS created_by, b.undone_at FROM promotion_batch b JOIN academic_session f ON f.id = b.from_session_id JOIN academic_session t ON t.id = b.to_session_id LEFT JOIN app_user u ON u.id = b.created_by WHERE b.school_id = $1 ORDER BY b.id DESC LIMIT 200`, [req.ctx.schoolId]);
  const n = await M.byIds(M.DB, M.scopeOfReq(req), rows.flatMap((r) => [r.class_id, r.section_id])); res.json(rows.map((r) => ({ ...r, class: n.get(r.class_id)?.name_en, section: n.get(r.section_id)?.name_en ?? null })));
}));
router.post('/promotions/:id/undo', all('delete'), idParam, h(async (req, res) => {
  await tx(async (db) => {
    await db.query('SELECT pg_advisory_xact_lock(hashtextextended($1, 0))', [`promo:${req.ctx.schoolId}`]);
    const { rows: [b] } = await db.query('SELECT * FROM promotion_batch WHERE id = $1 AND school_id = $2 AND undone_at IS NULL FOR UPDATE', [req.id, req.ctx.schoolId]); if (!b) throw E.notFound('Promotion not found or already undone');
    const { rows: locked } = await db.query("SELECT name FROM academic_session WHERE id = ANY($1::bigint[]) AND status = 'locked'", [[b.from_session_id, b.to_session_id]]); if (locked.length) throw E.locked(`Session ${locked[0].name} is locked`);
    const { rows: busy } = await db.query(`SELECT st.name_en FROM student st LEFT JOIN student_enrollment e ON e.student_id = st.id AND e.promotion_batch_id = $1
      WHERE (e.id IS NOT NULL AND (e.outcome IS NOT NULL OR st.status_code NOT IN ('active','suspended'))) OR (EXISTS (SELECT 1 FROM student_enrollment o WHERE o.student_id = st.id AND o.outcome_batch_id = $1 AND o.outcome = 'passed_out') AND st.status_code <> 'passed_out') LIMIT 5`, [b.id]);
    if (busy.length) throw E.conflict('Some students were changed after this promotion (TC, status or next promotion)', { students: busy.map((x) => x.name_en) });
    await db.query("UPDATE student SET status_code = 'active', status_reason = NULL, status_on = NULL WHERE id IN (SELECT student_id FROM student_enrollment WHERE outcome_batch_id = $1 AND outcome = 'passed_out')", [b.id]);
    await db.query('DELETE FROM student_enrollment WHERE promotion_batch_id = $1', [b.id]); await db.query('UPDATE student_enrollment SET outcome = NULL, outcome_batch_id = NULL WHERE outcome_batch_id = $1', [b.id]);
    await db.query('UPDATE promotion_batch SET undone_at = now(), undone_by = $2 WHERE id = $1', [b.id, req.ctx.userId]); await bumpPermVersion(db, req.ctx.schoolId);
    await audit(db, req, { action: 'promotion_undo', entity: 'promotion_batch', entityId: b.id, summary: 'Promotion undone', oldData: b.counts });
  });
  res.json({ ok: true });
}));
// Wrong class, double promotion or demotion in the middle of a session
router.post('/students/:id/change-class', can('promotion', 'edit'), requireOpenSession, idParam, body(z.object({ class_id: id, section_id: id.nullable().default(null), stream_id: id.nullable().default(null), subject_group_id: id.nullable().default(null), subject_ids: z.array(id).max(20).default([]), roll_no: id.nullable().optional(), reason: z.string().trim().min(3).max(300) })), h(async (req, res) => {
  const out = await tx(async (db) => {
    const s = await S.getStudent(db, req, req.id, { lock: true }), e = s.enrollment, b = req.body;
    if (!['active', 'suspended'].includes(s.status_code) || e?.session_id !== req.ctx.sessionId || e.outcome) throw E.conflict('This student is not studying in the selected session');
    if (b.class_id === e.class_id) throw E.bad('The student is already in this class');
    const p = await S.checkPlacement(db, req, b); await S.mustClassScope(db, req, p.class_id, p.section_id); const roll = await S.rollNo(db, e.session_id, p, b.roll_no, e.id);
    const { rows: [n] } = await db.query('UPDATE student_enrollment SET class_id=$2, section_id=$3, stream_id=$4, subject_group_id=$5, subject_ids=$6, roll_no=$7 WHERE id=$1 RETURNING *', [e.id, p.class_id, p.section_id, p.stream_id, p.subject_group_id, p.subject_ids, roll]);
    await audit(db, req, { action: 'class_change', entity: 'student', entityId: s.id, summary: `Class of ${s.name_en} changed: ${b.reason}`, oldData: e, newData: n }); return n;
  });
  res.json(out);
}));
module.exports = router;
