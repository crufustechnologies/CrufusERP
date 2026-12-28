/**
 * Master Dashboard ("All Institutes") and adding institutes.
 * CRUFUS sees every school, a Group Admin sees the schools of their client(s).
 * Open a school:  POST /auth/switch-school      Back:  POST /auth/leave-school
 */
const router = require('express').Router();
const { z } = require('zod');
const { q, tx } = require('../db');
const { E, h } = require('../lib/errors');
const { body, query, idParam } = require('../middleware/validate');
const { platformOnly, groupOnly } = require('../middleware/auth');
const { audit } = require('../lib/audit');
const { bumpPermVersion } = require('../lib/permissions');
const { createSchool, newSchoolBody, PROTECTED_MODULES } = require('../lib/provision');
const { assertOwnersRemain } = require('../lib/access');

router.get('/institutes', groupOnly, query(z.object({
  q: z.string().trim().optional(), organization_id: z.coerce.number().int().optional(), status: z.enum(['active', 'inactive']).optional(),
  page: z.coerce.number().int().min(1).default(1), limit: z.coerce.number().int().min(1).max(200).default(50),
})), h(async (req, res) => {
  const f = req.q, p = [req.ctx.isPlatformAdmin, req.ctx.orgIds], w = ['($1 OR s.organization_id = ANY($2::bigint[]))'];
  if (f.organization_id) { p.push(f.organization_id); w.push(`s.organization_id = $${p.length}`); }
  if (f.q) { p.push(`%${f.q}%`); w.push(`(s.name ILIKE $${p.length} OR s.name_hi ILIKE $${p.length} OR s.code ILIKE $${p.length} OR s.district ILIKE $${p.length} OR o.name ILIKE $${p.length})`); }
  const from = 'FROM school s JOIN organization o ON o.id = s.organization_id';
  const { rows: [summary] } = await q(
    `SELECT count(*)::int AS total, (count(*) FILTER (WHERE s.is_active AND o.is_active))::int AS active,
            (count(*) FILTER (WHERE NOT (s.is_active AND o.is_active)))::int AS inactive ${from} WHERE ${w.join(' AND ')}`, p);
  if (f.status) w.push(f.status === 'active' ? '(s.is_active AND o.is_active)' : 'NOT (s.is_active AND o.is_active)');
  const total = f.status ? summary[f.status] : summary.total;
  p.push(PROTECTED_MODULES, f.limit, (f.page - 1) * f.limit);
  const n = p.length;
  const { rows } = await q(
    `SELECT s.id, s.code, s.name, s.name_hi, s.school_type, s.board, s.district, s.logo_path, s.created_at,
       json_build_object('id', o.id, 'name', o.name) AS organization,
       (s.is_active AND o.is_active) AS is_active,
       CASE WHEN a.id IS NOT NULL THEN json_build_object('id', a.id, 'name', a.name, 'start_date', a.start_date, 'end_date', a.end_date, 'status', a.status) END AS current_session,
       m.modules, (SELECT count(*)::int FROM json_array_elements(m.modules)) AS active_modules, m.total_modules,
       (SELECT count(*)::int FROM user_school us JOIN app_user u ON u.id = us.user_id WHERE us.school_id = s.id AND us.is_active AND u.status = 'active') AS active_users,
       (SELECT max(l.created_at) FROM activity_log l WHERE l.school_id = s.id) AS last_activity_at,
       array_remove(ARRAY[
         CASE WHEN a.id IS NULL THEN 'NO_CURRENT_SESSION' END,
         CASE WHEN a.end_date < (now() AT TIME ZONE 'Asia/Kolkata')::date THEN 'SESSION_ENDED' END,
         CASE WHEN a.status = 'locked' THEN 'SESSION_LOCKED' END], NULL) AS alerts
     ${from}
     LEFT JOIN academic_session a ON a.school_id = s.id AND a.is_current
     CROSS JOIN LATERAL (
       SELECT COALESCE(json_agg(json_build_object('code', am.code, 'module_no', am.module_no, 'name_en', am.name_en, 'name_hi', am.name_hi) ORDER BY am.sort_order)
                FILTER (WHERE COALESCE(sm.is_enabled, true)), '[]') AS modules, count(*)::int AS total_modules
       FROM app_module am LEFT JOIN school_module sm ON sm.module_code = am.code AND sm.school_id = s.id
       WHERE am.is_active AND am.code <> ALL($${n - 2}::text[])) m
     WHERE ${w.join(' AND ')} ORDER BY (s.is_active AND o.is_active) DESC, o.name, s.name, s.id LIMIT $${n - 1} OFFSET $${n}`, p);
  res.json({ summary, total, page: f.page, limit: f.limit, rows });
}));

// Add institute: CRUFUS always; Group Admin when CRUFUS allowed it (can_add_schools, max_schools)
const add = h(async (req, res) => {
  if (!req.ctx.isPlatformAdmin) {
    if (!req.body.organization_id && req.ctx.orgIds.length === 1) req.body.organization_id = req.ctx.orgIds[0];
    if (!req.body.organization_id) throw E.bad('Select the group');
    if (!req.ctx.orgIds.includes(req.body.organization_id)) throw E.notFound('Client not found');
  }
  res.status(201).json(await tx((db) => createSchool(db, req, req.body)));
});
router.post('/institutes', groupOnly, body(newSchoolBody), add);
router.post('/platform/schools', platformOnly, body(newSchoolBody), add); // old address, same work

router.get('/platform/schools', platformOnly, h(async (req, res) => {
  const { rows } = await q(`SELECT s.id, s.code, s.name, s.district, s.is_active, s.created_at, s.organization_id,
    (SELECT count(*) FROM user_school us WHERE us.school_id = s.id) AS users FROM school s ORDER BY s.created_at DESC`);
  res.json(rows);
}));

router.put('/platform/schools/:id/status', platformOnly, idParam, body(z.object({ is_active: z.boolean() })), h(async (req, res) => {
  await tx(async (db) => {
    const { rowCount } = await db.query('UPDATE school SET is_active = $2 WHERE id = $1', [req.id, req.body.is_active]);
    if (!rowCount) throw E.notFound();
    await audit(db, req, { schoolId: req.id, action: req.body.is_active ? 'activate' : 'deactivate', entity: 'school', entityId: req.id });
  });
  res.json({ ok: true });
}));

// Put an existing school under a client (e.g. three old schools of one owner). The school's own settings stay as they are.
router.put('/platform/schools/:id/organization', platformOnly, idParam, body(z.object({ organization_id: z.number().int().positive() })), h(async (req, res) => {
  await tx(async (db) => {
    const { rows: [s] } = await db.query('SELECT id, code, organization_id FROM school WHERE id = $1 FOR UPDATE', [req.id]);
    if (!s) throw E.notFound('School not found');
    const { rows: [o] } = await db.query('SELECT id, name FROM organization WHERE id = $1 AND is_active FOR UPDATE', [req.body.organization_id]);
    if (!o) throw E.notFound('Client not found');
    if (s.organization_id !== o.id) { // students point to the old client's common master items, which the school would lose
      const { rowCount } = await db.query(`SELECT 1 FROM master_item WHERE organization_id = $1 AND NOT is_deleted
        AND EXISTS (SELECT 1 FROM student WHERE school_id = $2)`, [s.organization_id, s.id]);
      if (rowCount) throw E.conflict('This school already has students who may use the common masters of its present client. It cannot be moved from here.');
    }
    await db.query('UPDATE school SET organization_id = $2 WHERE id = $1', [s.id, o.id]);
    await assertOwnersRemain(db, [s.id]);
    await bumpPermVersion(db, s.id);
    await audit(db, req, { schoolId: s.id, organizationId: o.id, action: 'move_organization', entity: 'school', entityId: s.id, summary: `School ${s.code} moved to client ${o.name}`,
      oldData: { organization_id: s.organization_id }, newData: { organization_id: o.id } });
  });
  res.json({ ok: true });
}));
module.exports = router;
