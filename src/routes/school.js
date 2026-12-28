/** School / Branch profile, modules on-off, academic sessions */
const router = require('express').Router();
const { z } = require('zod');
const { q, tx } = require('../db');
const { E, h } = require('../lib/errors');
const { body, idParam } = require('../middleware/validate');
const { can } = require('../middleware/auth');
const { audit } = require('../lib/audit');
const { bumpPermVersion } = require('../lib/permissions');
const { PROTECTED_MODULES, schoolProfile: profile } = require('../lib/provision');

const date = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'Use YYYY-MM-DD');

// ===== School profile =====
router.get('/school', can('school_profile', 'view'), h(async (req, res) => {
  const { rows: [s] } = await q('SELECT * FROM school WHERE id = $1', [req.ctx.schoolId]);
  delete s.perm_version;
  res.json(s);
}));

router.put('/school', can('school_profile', 'edit'), body(profile), h(async (req, res) => {
  const out = await tx(async (db) => {
    const { rows: [old] } = await db.query('SELECT * FROM school WHERE id = $1 FOR UPDATE', [req.ctx.schoolId]);
    const keys = Object.keys(req.body);
    const { rows: [s] } = await db.query(
      `UPDATE school SET ${keys.map((k, i) => `${k} = $${i + 2}`).join(', ')} WHERE id = $1 RETURNING *`,
      [req.ctx.schoolId, ...keys.map((k) => (req.body[k] === '' ? null : req.body[k]))]);
    await audit(db, req, { action: 'update', entity: 'school', entityId: s.id, summary: 'School profile updated', oldData: old, newData: s });
    return s;
  });
  res.json(out);
}));

// Modules on/off (a school that does not use Transport can hide it)
router.get('/school/modules', can('school_profile', 'view'), h(async (req, res) => {
  const { rows } = await q(
    `SELECT m.code, m.module_no, m.parent_code, m.name_en, m.name_hi, COALESCE(sm.is_enabled, true) AS is_enabled
     FROM app_module m LEFT JOIN school_module sm ON sm.school_id = $1 AND sm.module_code = m.code
     WHERE m.is_active ORDER BY m.sort_order`, [req.ctx.schoolId]);
  res.json(rows);
}));

router.put('/school/modules', can('school_profile', 'edit'), body(z.object({
  modules: z.array(z.object({ code: z.string(), is_enabled: z.boolean() })).min(1),
})), h(async (req, res) => {
  const bad = req.body.modules.filter((m) => PROTECTED_MODULES.includes(m.code) && !m.is_enabled);
  if (bad.length) throw E.bad('These system modules cannot be switched off', { modules: bad.map((m) => m.code) });
  await tx(async (db) => {
    for (const m of req.body.modules) {
      const { rowCount } = await db.query(
        `INSERT INTO school_module (school_id, module_code, is_enabled) SELECT $1, code, $3 FROM app_module WHERE code = $2
         ON CONFLICT (school_id, module_code) DO UPDATE SET is_enabled = EXCLUDED.is_enabled`, [req.ctx.schoolId, m.code, m.is_enabled]);
      if (!rowCount) throw E.bad(`Unknown module ${m.code}`);
    }
    await bumpPermVersion(db, req.ctx.schoolId);
    await audit(db, req, { action: 'update', entity: 'school_module', summary: 'Modules switched on/off', newData: req.body.modules });
  });
  res.json({ ok: true });
}));

// ===== Academic sessions =====
const sessionBody = z.object({ name: z.string().trim().min(4).max(20), start_date: date, end_date: date })
  .refine((v) => v.end_date > v.start_date, { message: 'End date must be after start date', path: ['end_date'] });

router.get('/sessions', can('sessions', 'view'), h(async (req, res) => {
  const { rows } = await q('SELECT * FROM academic_session WHERE school_id = $1 ORDER BY start_date DESC', [req.ctx.schoolId]);
  res.json(rows);
}));

async function noOverlap(db, schoolId, s, exceptId = 0) {
  const { rows } = await db.query(
    `SELECT name FROM academic_session WHERE school_id = $1 AND id <> $4 AND daterange(start_date, end_date, '[]') && daterange($2::date, $3::date, '[]')`,
    [schoolId, s.start_date, s.end_date, exceptId]);
  if (rows.length) throw E.conflict(`Dates overlap with session ${rows[0].name}`);
}

router.post('/sessions', can('sessions', 'add'), body(sessionBody), h(async (req, res) => {
  const out = await tx(async (db) => {
    await noOverlap(db, req.ctx.schoolId, req.body);
    const { rows: [s] } = await db.query(
      'INSERT INTO academic_session (school_id, name, start_date, end_date) VALUES ($1,$2,$3,$4) RETURNING *',
      [req.ctx.schoolId, req.body.name, req.body.start_date, req.body.end_date]);
    await audit(db, req, { action: 'create', entity: 'academic_session', entityId: s.id, summary: `Session ${s.name} added`, newData: s });
    return s;
  });
  res.status(201).json(out);
}));

async function getSession(db, req, lock = false) {
  const { rows: [s] } = await db.query(`SELECT * FROM academic_session WHERE id = $1 AND school_id = $2 ${lock ? 'FOR UPDATE' : ''}`, [req.id, req.ctx.schoolId]);
  if (!s) throw E.notFound('Session not found');
  return s;
}

router.put('/sessions/:id', can('sessions', 'edit'), idParam, body(sessionBody), h(async (req, res) => {
  const out = await tx(async (db) => {
    const old = await getSession(db, req, true);
    if (old.status === 'locked') throw E.locked('Session is locked. Unlock it first.');
    await noOverlap(db, req.ctx.schoolId, req.body, req.id);
    const { rows: [s] } = await db.query('UPDATE academic_session SET name=$2, start_date=$3, end_date=$4 WHERE id=$1 RETURNING *',
      [req.id, req.body.name, req.body.start_date, req.body.end_date]);
    await audit(db, req, { action: 'update', entity: 'academic_session', entityId: s.id, oldData: old, newData: s });
    return s;
  });
  res.json(out);
}));

router.post('/sessions/:id/set-current', can('sessions', 'edit'), idParam, h(async (req, res) => {
  await tx(async (db) => {
    const s = await getSession(db, req, true);
    await db.query('UPDATE academic_session SET is_current = false WHERE school_id = $1 AND is_current', [req.ctx.schoolId]);
    await db.query('UPDATE academic_session SET is_current = true WHERE id = $1', [s.id]);
    await audit(db, req, { action: 'set_current', entity: 'academic_session', entityId: s.id, summary: `Current session -> ${s.name}` });
  });
  res.json({ ok: true });
}));

for (const [path, status] of [['lock', 'locked'], ['unlock', 'open']]) {
  router.post(`/sessions/:id/${path}`, can('sessions', 'edit'), idParam, h(async (req, res) => {
    await tx(async (db) => {
      const s = await getSession(db, req, true);
      await db.query('UPDATE academic_session SET status = $2 WHERE id = $1', [s.id, status]);
      await audit(db, req, { action: path, entity: 'academic_session', entityId: s.id, summary: `Session ${s.name} ${status}` });
    });
    res.json({ ok: true });
  }));
}

router.delete('/sessions/:id', can('sessions', 'delete'), idParam, h(async (req, res) => {
  await tx(async (db) => {
    const s = await getSession(db, req, true);
    if (s.is_current) throw E.conflict('Current session cannot be deleted');
    const { rows: [used] } = await db.query('SELECT 1 FROM activity_log WHERE session_id = $1 LIMIT 1', [s.id]);
    if (used) throw E.conflict('Session already has work recorded. Lock it instead of deleting.');
    await db.query('DELETE FROM academic_session WHERE id = $1', [s.id]);
    await audit(db, req, { action: 'delete', entity: 'academic_session', entityId: s.id, oldData: s });
  });
  res.json({ ok: true });
}));

module.exports = router;
