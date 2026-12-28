/** Clients (groups): details, limits, Group Admins, client-level activity. Global settings are in settings.js */
const router = require('express').Router();
const bcrypt = require('bcryptjs');
const { z } = require('zod');
const { q, tx } = require('../db');
const { E, h } = require('../lib/errors');
const { body, query, idParam } = require('../middleware/validate');
const { platformOnly, groupOnly } = require('../middleware/auth');
const { audit } = require('../lib/audit');
const { bumpOrgPermVersion } = require('../lib/permissions');
const { createOrganization } = require('../lib/provision');
const { revokeAllSessions } = require('../lib/tokens');
const { assertOwnersRemain, guardAccount } = require('../lib/access');
const { copyForm } = require('../lib/formCopy');
const { dryRun } = require('../lib/settings');
const { assignSchoolAdmin } = require('../lib/schoolAdmins');

const opt = z.string().trim().max(300).optional().nullable();
const details = z.object({ name: z.string().trim().min(2).max(200), name_hi: opt, reg_no: opt, address: opt, phone: opt, email: z.string().email().optional().nullable().or(z.literal('')) });
const limits = { can_add_schools: z.boolean().optional(), max_schools: z.number().int().positive().max(1000).optional().nullable() };

/** /organizations/:id/... : CRUFUS or a Group Admin of exactly this client */
const orgAccess = [groupOnly, idParam, (req, res, next) =>
  (req.ctx.isPlatformAdmin || req.ctx.orgIds.includes(req.id) ? next() : next(E.notFound('Client not found')))];

router.get('/organizations', groupOnly, h(async (req, res) => {
  const { rows } = await q(
    `SELECT o.*, (SELECT count(*)::int FROM school s WHERE s.organization_id = o.id AND s.is_active) AS active_schools,
       (SELECT count(*)::int FROM organization_admin oa WHERE oa.organization_id = o.id) AS group_admins
     FROM organization o WHERE $1 OR o.id = ANY($2::bigint[]) ORDER BY o.name, o.id`, [req.ctx.isPlatformAdmin, req.ctx.orgIds]);
  res.json(rows);
}));

router.post('/organizations', platformOnly, body(details.extend(limits)), h(async (req, res) => {
  res.status(201).json(await tx((db) => createOrganization(db, req, req.body)));
}));

// Group Admin edits the details; only CRUFUS edits limits and status
router.put('/organizations/:id', orgAccess, body(details.partial().extend({ ...limits, is_active: z.boolean().optional() })), h(async (req, res) => {
  const keys = Object.keys(req.body);
  if (!keys.length) throw E.bad('Nothing to save');
  if (!req.ctx.isPlatformAdmin && keys.some((k) => ['can_add_schools', 'max_schools', 'is_active'].includes(k))) throw E.forbidden('Only CRUFUS can change limits or status');
  const out = await tx(async (db) => {
    const { rows: [old] } = await db.query('SELECT * FROM organization WHERE id = $1 FOR UPDATE', [req.id]);
    if (!old) throw E.notFound('Client not found');
    const { rows: [o] } = await db.query(`UPDATE organization SET ${keys.map((k, i) => `${k} = $${i + 2}`).join(', ')} WHERE id = $1 RETURNING *`,
      [req.id, ...keys.map((k) => (req.body[k] === '' ? null : req.body[k]))]);
    await audit(db, req, { schoolId: null, organizationId: o.id, action: 'update', entity: 'organization', entityId: o.id, summary: `Client ${o.name} updated`, oldData: old, newData: o });
    return o;
  });
  res.json(out);
}));

// ----- Group Admins -----
router.get('/organizations/:id/admins', orgAccess, h(async (req, res) => {
  const { rows } = await q(
    `SELECT u.id, u.username, u.full_name, u.mobile, u.email, u.status, u.last_login_at, oa.created_at AS since
     FROM organization_admin oa JOIN app_user u ON u.id = oa.user_id WHERE oa.organization_id = $1 ORDER BY u.full_name`, [req.id]);
  res.json(rows);
}));

// Either { existing_username } (staff already working in this client's schools) or a new login
router.post('/organizations/:id/admins', orgAccess, body(z.union([
  z.object({ existing_username: z.string().trim().min(3) }).strict(),
  z.object({ username: z.string().trim().regex(/^[A-Za-z0-9._@-]{3,60}$/, '3-60 letters, numbers, . _ @ -'), full_name: z.string().trim().min(2).max(120),
    mobile: z.string().trim().regex(/^[6-9]\d{9}$/, '10 digit mobile').optional().nullable(), email: z.string().email().optional().nullable(),
    password: z.string().min(8).regex(/[A-Za-z]/, 'Password must have letters').regex(/[0-9]/, 'Password must have numbers') }).strict(),
])), h(async (req, res) => {
  const b = req.body;
  const out = await tx(async (db) => {
    const { rows: [o] } = await db.query('SELECT id, name FROM organization WHERE id = $1 FOR UPDATE', [req.id]);
    if (!o) throw E.notFound('Client not found');
    let u;
    if (b.existing_username) {
      ({ rows: [u] } = await db.query(
        `SELECT u.id, u.username, u.full_name, u.status FROM app_user u WHERE lower(u.username) = lower($1) AND u.user_type = 'staff' AND NOT u.is_platform_admin
           AND EXISTS (SELECT 1 FROM user_school us JOIN school s ON s.id = us.school_id WHERE us.user_id = u.id AND us.is_active AND s.organization_id = $2)`,
        [b.existing_username, o.id]));
      if (!u) throw E.notFound('No such staff user in the schools of this group');
      if (u.status !== 'active') throw E.conflict('This user is blocked. Unblock first.');
    } else {
      ({ rows: [u] } = await db.query(
        `INSERT INTO app_user (username, full_name, mobile, email, password_hash, user_type, must_change_password, created_by)
         VALUES ($1,$2,$3,$4,$5,'staff',true,$6) RETURNING id, username, full_name, status`,
        [b.username, b.full_name, b.mobile || null, b.email || null, await bcrypt.hash(b.password, 11), req.ctx.userId]));
    }
    const { rowCount } = await db.query('INSERT INTO organization_admin (organization_id, user_id, created_by) VALUES ($1,$2,$3) ON CONFLICT DO NOTHING', [o.id, u.id, req.ctx.userId]);
    if (!rowCount) throw E.conflict('Already a Group Admin');
    await bumpOrgPermVersion(db, o.id);
    await audit(db, req, { schoolId: null, organizationId: o.id, action: 'group_admin_add', entity: 'app_user', entityId: u.id, summary: `${u.username} is now Group Admin of ${o.name}` });
    return u;
  });
  res.status(201).json(out);
}));

// Forgotten password of a Group Admin
router.post('/organizations/:id/admins/:userId/reset-password', orgAccess, body(z.object({
  new_password: z.string().min(8).regex(/[A-Za-z]/, 'Password must have letters').regex(/[0-9]/, 'Password must have numbers') })), h(async (req, res) => {
  await tx(async (db) => {
    const { rows: [u] } = await db.query(
      `SELECT u.id, u.username FROM organization_admin oa JOIN app_user u ON u.id = oa.user_id WHERE oa.organization_id = $1 AND u.id = $2`, [req.id, Number(req.params.userId) || 0]);
    if (!u) throw E.notFound('Not a Group Admin of this client');
    if (u.id === req.ctx.userId) throw E.bad('Use change password for your own login');
    await guardAccount(db, req, u);
    await db.query('UPDATE app_user SET password_hash=$2, must_change_password=true, failed_attempts=0, locked_until=NULL WHERE id=$1', [u.id, await bcrypt.hash(req.body.new_password, 11)]);
    await revokeAllSessions(db, u.id);
    await audit(db, req, { schoolId: null, organizationId: req.id, action: 'password_reset', entity: 'app_user', entityId: u.id, summary: `Password reset for ${u.username}` });
  });
  res.json({ ok: true });
}));

router.delete('/organizations/:id/admins/:userId', orgAccess, h(async (req, res) => {
  const userId = Number(req.params.userId) || 0;
  if (userId === req.ctx.userId) throw E.bad('You cannot remove yourself');
  await tx(async (db) => {
    await db.query('SELECT id FROM organization WHERE id = $1 FOR UPDATE', [req.id]);
    const { rowCount } = await db.query('DELETE FROM organization_admin WHERE organization_id = $1 AND user_id = $2', [req.id, userId]);
    if (!rowCount) throw E.notFound('Not a Group Admin of this client');
    const { rows } = await db.query('SELECT id FROM school WHERE organization_id = $1', [req.id]);
    await assertOwnersRemain(db, rows.map((s) => s.id)); // every school must still have somebody
    await bumpOrgPermVersion(db, req.id);
    await audit(db, req, { schoolId: null, organizationId: req.id, action: 'group_admin_remove', entity: 'app_user', entityId: userId, summary: 'Group Admin removed' });
  });
  res.json({ ok: true });
}));

// ----- Manage Admins: find a user of this client, then make them School Admin of many schools at once -----
// Shows only this client's staff and only this client's schools. Schools to tick: GET /institutes?organization_id=&status=active
router.get('/organizations/:id/users', orgAccess, query(z.object({ q: z.string().trim().max(100).optional(),
  page: z.coerce.number().int().min(1).default(1), limit: z.coerce.number().int().min(1).max(100).default(20) })), h(async (req, res) => {
  const p = [req.id];
  let w = `u.user_type = 'staff' AND u.status = 'active' AND NOT u.is_platform_admin
    AND (EXISTS (SELECT 1 FROM user_school us JOIN school s ON s.id = us.school_id WHERE us.user_id = u.id AND us.is_active AND s.organization_id = $1)
      OR EXISTS (SELECT 1 FROM organization_admin oa WHERE oa.user_id = u.id AND oa.organization_id = $1))`;
  if (req.q.q) { p.push(`%${req.q.q.replace(/[\\%_]/g, "\\$&")}%`); w += " AND (u.full_name ILIKE $2 OR u.username ILIKE $2 OR u.mobile ILIKE $2)"; }
  const { rows: [{ total }] } = await q(`SELECT count(*)::int AS total FROM app_user u WHERE ${w}`, p);
  const { rows } = await q(
    `SELECT u.id, u.username, u.full_name, u.mobile,
       EXISTS (SELECT 1 FROM organization_admin oa WHERE oa.user_id = u.id AND oa.organization_id = $1) AS is_group_admin,
       COALESCE((SELECT json_agg(json_build_object('school_id', s.id, 'code', s.code, 'name', s.name, 'membership_active', us.is_active,
           'is_school_admin', us.is_active AND EXISTS (SELECT 1 FROM user_role ur JOIN role r ON r.id = ur.role_id AND r.is_owner WHERE ur.user_id = u.id AND ur.school_id = s.id)) ORDER BY s.name)
         FROM user_school us JOIN school s ON s.id = us.school_id WHERE us.user_id = u.id AND s.organization_id = $1), '[]') AS schools
     FROM app_user u WHERE ${w} ORDER BY u.full_name, u.id LIMIT ${req.q.limit} OFFSET ${(req.q.page - 1) * req.q.limit}`, p);
  res.json({ total, page: req.q.page, limit: req.q.limit, rows });
}));
router.post('/organizations/:id/school-admin-assignments', orgAccess, body(z.object({
  user_id: z.number().int().positive(), school_ids: z.array(z.number().int().positive()).min(1, 'Select at least one school').max(200),
}).strict()), h(async (req, res) => {
  res.json(await tx((db) => assignSchoolAdmin(db, req, req.id, req.body.user_id, req.body.school_ids)));
}));

// Same admission form in many schools. ?dry_run=true shows what would happen
router.post('/organizations/:id/form-copies', orgAccess, query(z.object({ dry_run: z.enum(['true', 'false']).default('false') })), body(z.object({ from_school_id: z.number().int().positive(), to_school_ids: z.array(z.number().int().positive()).min(1).max(200) }).strict()), h(async (req, res) => {
  const go = (db) => copyForm(db, req, req.id, 'admission', req.body.from_school_id, [...new Set(req.body.to_school_ids)]);
  res.json(req.q.dry_run === 'true' ? { dry_run: true, ...(await dryRun(go)) } : await tx(go));
}));

router.get('/organizations/:id/activity', orgAccess, query(z.object({ page: z.coerce.number().int().min(1).default(1), limit: z.coerce.number().int().min(1).max(200).default(50) })), h(async (req, res) => {
  const { rows: [{ total }] } = await q('SELECT count(*)::int AS total FROM activity_log WHERE organization_id = $1', [req.id]);
  const { rows } = await q(
    `SELECT l.id, l.created_at, l.action, l.entity, l.entity_id, l.summary, u.full_name, s.name AS school_name, l.old_data, l.new_data
     FROM activity_log l LEFT JOIN app_user u ON u.id = l.user_id LEFT JOIN school s ON s.id = l.school_id
     WHERE l.organization_id = $1 ORDER BY l.id DESC LIMIT $2 OFFSET $3`, [req.id, req.q.limit, (req.q.page - 1) * req.q.limit]);
  res.json({ total, page: req.q.page, limit: req.q.limit, rows });
}));

router.use(require('./globalSettings')(orgAccess));
router.use(require('./masters')({ base: '/organizations/:id/masters', guard: () => orgAccess, optionsGuard: orgAccess, scopeOf: (req) => ({ orgId: req.id, schoolId: null }) }));
module.exports = router;
