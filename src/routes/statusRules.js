/** Rights and message on the student's page after suspension, TC, passing out ... The school decides. */
const router = require('express').Router();
const { z } = require('zod');
const { q, tx } = require('../db');
const { E, h } = require('../lib/errors');
const { body } = require('../middleware/validate');
const { can } = require('../middleware/auth');
const { audit } = require('../lib/audit');
const { bumpPermVersion } = require('../lib/permissions');
const STATUS = ['pending', 'suspended', 'left', 'passed_out', 'dropout', 'rejected'];

const studentRights = async (db, schoolId) => (await db.query(`SELECT p.module_code || '.' || p.action_code AS code, m.name_en AS module_en, m.name_hi AS module_hi, a.name_en, a.name_hi FROM role r JOIN role_permission rp ON rp.role_id = r.id JOIN permission p ON p.id = rp.permission_id
  JOIN app_module m ON m.code = p.module_code JOIN app_action a ON a.code = p.action_code WHERE r.school_id = $1 AND r.system_kind = 'student' ORDER BY m.sort_order, a.sort_order`, [schoolId])).rows;
router.get('/student-status-rules', can('settings', 'view'), h(async (req, res) => {
  const { rows } = await q('SELECT status_code, keep, message FROM student_status_rule WHERE school_id = $1', [req.ctx.schoolId]);
  res.json({ rights: (await studentRights({ query: q }, req.ctx.schoolId)).filter((r) => r.code !== 'mobile_app.view'), rules: STATUS.map((s) => rows.find((r) => r.status_code === s) || { status_code: s, keep: [], message: null }) });
}));
router.put('/student-status-rules/:status', can('settings', 'edit'), body(z.object({ keep: z.array(z.string()).max(300), message: z.string().trim().max(500).nullable().optional() }).strict()), h(async (req, res) => {
  const s = req.params.status; if (!STATUS.includes(s)) throw E.notFound('Status not found');
  await tx(async (db) => {
    const may = new Set((await studentRights(db, req.ctx.schoolId)).map((r) => r.code)), keep = [...new Set(req.body.keep)], wrong = keep.filter((k) => !may.has(k)); if (wrong.length) throw E.bad('The Student role does not have this right', { wrong });
    const { rows: [old] } = await db.query('SELECT keep, message FROM student_status_rule WHERE school_id = $1 AND status_code = $2', [req.ctx.schoolId, s]);
    await db.query('INSERT INTO student_status_rule (school_id, status_code, keep, message, updated_by) VALUES ($1,$2,$3,$4,$5) ON CONFLICT (school_id, status_code) DO UPDATE SET keep = EXCLUDED.keep, message = EXCLUDED.message, updated_by = EXCLUDED.updated_by, updated_at = now()', [req.ctx.schoolId, s, keep, req.body.message || null, req.ctx.userId]);
    await bumpPermVersion(db, req.ctx.schoolId); await audit(db, req, { action: 'update', entity: 'student_status_rule', entityId: s, summary: `Rights of students with status "${s}" changed`, oldData: old, newData: req.body });
  });
  res.json({ ok: true });
}));
module.exports = router;
