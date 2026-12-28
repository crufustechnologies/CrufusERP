/**
 * Users of a school. The school creates users, gives them one or more roles,
 * optional personal allow/deny, resets passwords, blocks / unblocks.
 */
const router = require('express').Router();
const bcrypt = require('bcryptjs');
const crypto = require('crypto');
const { z } = require('zod');
const { q, tx } = require('../db');
const { E, h } = require('../lib/errors');
const { body, query, idParam } = require('../middleware/validate');
const { can, requireOpenSession } = require('../middleware/auth');
const M = require('../lib/masters');
const { audit } = require('../lib/audit');
const { revokeAllSessions } = require('../lib/tokens');
const { bumpPermVersion, resolvePermissions, assertCanGrant, loadEffective } = require('../lib/permissions');
const { getSetting } = require('../lib/settings');
const { assertOwnersRemain, schoolsOfUser, guardAccount } = require('../lib/access');

const opt = z.string().trim().max(200).optional().nullable();
const userBody = z.object({
  full_name: z.string().trim().min(2).max(120),
  mobile: z.string().trim().regex(/^[6-9]\d{9}$/, '10 digit mobile').optional().nullable().or(z.literal('')),
  email: z.string().trim().email().optional().nullable().or(z.literal('')),
  user_type: z.enum(['staff', 'student', 'parent']).optional(),
});

/** Temporary password like Kbv@4821xq – shown once to the admin */
const tempPassword = () => 'Cr' + crypto.randomInt(1000, 9999) + crypto.randomBytes(3).toString('hex');

async function checkPassword(schoolId, pw) {
  const min = Number(await getSetting(schoolId, 'security.password_min_length')) || 8;
  if (pw.length < min) throw E.bad(`Password must be at least ${min} characters`);
  if (!/[A-Za-z]/.test(pw) || !/[0-9]/.test(pw)) throw E.bad('Password must have letters and numbers');
}

/** Load a user who belongs to this school, with an "is owner" flag */
async function getUser(db, req, lock) {
  const { rows: [u] } = await db.query(
    `SELECT u.id, u.username, u.full_name, u.mobile, u.email, u.user_type, u.status, u.must_change_password, u.last_login_at, u.created_at,
       us.is_active AS school_active,
       EXISTS (SELECT 1 FROM user_role ur JOIN role r ON r.id = ur.role_id WHERE ur.user_id = u.id AND ur.school_id = $2 AND r.is_owner) AS is_owner
     FROM app_user u JOIN user_school us ON us.user_id = u.id AND us.school_id = $2
     WHERE u.id = $1 AND NOT u.is_platform_admin ${lock ? 'FOR UPDATE OF u' : ''}`, [req.id, req.ctx.schoolId]);
  if (!u) throw E.notFound('User not found');
  return u;
}
/** Only a School Admin may change another School Admin */
const guardOwnerTarget = (req, u) => { if (u.is_owner && !req.ctx.isOwner) throw E.forbidden('Only School Admin can change a School Admin'); };

/** Roles being given: must belong to the school, and the giver must hold all their permissions */
async function checkRoles(db, req, roleIds) {
  if (!roleIds.length) return [];
  const { rows } = await db.query('SELECT id, name, is_owner, is_active FROM role WHERE school_id = $1 AND id = ANY($2::bigint[])', [req.ctx.schoolId, roleIds]);
  if (rows.length !== new Set(roleIds).size) throw E.bad('Unknown role');
  if (rows.some((r) => r.is_owner) && !req.ctx.isOwner) throw E.forbidden('Only School Admin can give the School Admin role');
  if (!req.ctx.isOwner) {
    const { rows: perms } = await db.query(
      `SELECT p.module_code AS module, p.action_code AS action, rp.scope FROM role_permission rp JOIN permission p ON p.id = rp.permission_id
       WHERE rp.role_id = ANY($1::bigint[])`, [roleIds]);
    assertCanGrant(req.ctx, perms);
  }
  return rows;
}

// ----- List / search -----
router.get('/users', can('users', 'view'), query(z.object({
  q: z.string().optional(), role_id: z.coerce.number().int().optional(), status: z.enum(['active', 'blocked']).optional(),
  user_type: z.enum(['staff', 'student', 'parent']).optional(),
  page: z.coerce.number().int().min(1).default(1), limit: z.coerce.number().int().min(1).max(200).default(50),
})), h(async (req, res) => {
  const f = req.q, p = [req.ctx.schoolId], w = ['us.school_id = $1', 'NOT u.is_platform_admin'];
  if (f.q) { p.push(`%${f.q}%`); w.push(`(u.full_name ILIKE $${p.length} OR u.username ILIKE $${p.length} OR u.mobile ILIKE $${p.length})`); }
  if (f.status) { p.push(f.status); w.push(`u.status = $${p.length}`); }
  if (f.user_type) { p.push(f.user_type); w.push(`u.user_type = $${p.length}`); }
  if (f.role_id) { p.push(f.role_id); w.push(`EXISTS (SELECT 1 FROM user_role x WHERE x.user_id = u.id AND x.school_id = $1 AND x.role_id = $${p.length})`); }
  const where = w.join(' AND ');
  const { rows: [{ total }] } = await q(`SELECT count(*)::int AS total FROM app_user u JOIN user_school us ON us.user_id = u.id WHERE ${where}`, p);
  p.push(f.limit, (f.page - 1) * f.limit);
  const { rows } = await q(
    `SELECT u.id, u.username, u.full_name, u.mobile, u.email, u.user_type, u.status, u.last_login_at, us.is_active AS school_active,
       COALESCE((SELECT json_agg(json_build_object('id', r.id, 'name', r.name, 'is_owner', r.is_owner) ORDER BY r.sort_order)
                 FROM user_role ur JOIN role r ON r.id = ur.role_id WHERE ur.user_id = u.id AND ur.school_id = $1), '[]') AS roles
     FROM app_user u JOIN user_school us ON us.user_id = u.id WHERE ${where}
     ORDER BY u.full_name LIMIT $${p.length - 1} OFFSET $${p.length}`, p);
  res.json({ total, page: f.page, limit: f.limit, rows });
}));

router.get('/users/:id', can('users', 'view'), idParam, h(async (req, res) => {
  const u = await getUser({ query: q }, req);
  const { rows: roles } = await q(`SELECT r.id, r.name, r.name_hi, r.is_owner FROM user_role ur JOIN role r ON r.id = ur.role_id WHERE ur.user_id = $1 AND ur.school_id = $2`, [u.id, req.ctx.schoolId]);
  const { rows: overrides } = await q(
    `SELECT p.module_code AS module, p.action_code AS action, o.effect, o.scope FROM user_permission_override o JOIN permission p ON p.id = o.permission_id
     WHERE o.user_id = $1 AND o.school_id = $2 ORDER BY 1, 2`, [u.id, req.ctx.schoolId]);
  res.json({ ...u, roles, overrides });
}));

router.get('/users/:id/effective-permissions', can('users', 'view'), idParam, h(async (req, res) => {
  const u = await getUser({ query: q }, req);
  const { rows: [s] } = await q('SELECT perm_version FROM school WHERE id = $1', [req.ctx.schoolId]);
  const eff = await loadEffective(u.id, req.ctx.schoolId, s.perm_version, false);
  res.json({ is_owner: eff.isOwner, permissions: Object.fromEntries(eff.perms) });
}));

// ----- Create -----
router.post('/users', can('users', 'add'), body(userBody.extend({
  username: z.string().trim().regex(/^[A-Za-z0-9._@-]{3,60}$/, '3-60 letters, numbers, . _ @ -'),
  password: z.string().optional(),            // blank -> a temporary password is generated
  role_ids: z.array(z.number().int().positive()).default([]),
})), h(async (req, res) => {
  const b = req.body;
  const password = b.password || tempPassword();
  await checkPassword(req.ctx.schoolId, password);
  const out = await tx(async (db) => {
    const roles = await checkRoles(db, req, b.role_ids);
    const { rows: [u] } = await db.query(
      `INSERT INTO app_user (username, full_name, mobile, email, user_type, password_hash, must_change_password, created_by)
       VALUES ($1,$2,$3,$4,COALESCE($5,'staff'),$6,true,$7) RETURNING id, username, full_name, mobile, email, user_type, status`,
      [b.username, b.full_name, b.mobile || null, b.email || null, b.user_type, await bcrypt.hash(password, 11), req.ctx.userId]);
    await db.query('INSERT INTO user_school (user_id, school_id, is_default) VALUES ($1,$2,true)', [u.id, req.ctx.schoolId]);
    for (const r of roles) await db.query('INSERT INTO user_role (user_id, school_id, role_id) VALUES ($1,$2,$3)', [u.id, req.ctx.schoolId, r.id]);
    await bumpPermVersion(db, req.ctx.schoolId);
    await audit(db, req, { action: 'create', entity: 'app_user', entityId: u.id, summary: `User ${u.username} created`, newData: { ...u, roles: roles.map((r) => r.name) } });
    return { ...u, roles, temporary_password: b.password ? undefined : password };
  });
  res.status(201).json(out);
}));

// ----- Give an existing user of a sister school (same client) access here: one login, many schools -----
router.post('/users/link', can('users', 'add'), body(z.object({
  username: z.string().trim().min(3).max(60),                 // username or mobile
  role_ids: z.array(z.number().int().positive()).default([]),
})), h(async (req, res) => {
  const out = await tx(async (db) => {
    const roles = await checkRoles(db, req, req.body.role_ids);
    const { rows: [u] } = await db.query(
      `SELECT u.id, u.username, u.full_name, u.mobile, u.user_type, u.status FROM app_user u
       WHERE (lower(u.username) = lower($1) OR (u.mobile = $1 AND u.user_type = 'staff')) AND NOT u.is_platform_admin
         AND (EXISTS (SELECT 1 FROM user_school us JOIN school s ON s.id = us.school_id WHERE us.user_id = u.id AND s.organization_id = $2)
           OR EXISTS (SELECT 1 FROM organization_admin oa WHERE oa.user_id = u.id AND oa.organization_id = $2))
       ORDER BY lower(u.username) = lower($1) DESC LIMIT 1 FOR UPDATE OF u`, [req.body.username, req.ctx.organizationId]);
    if (!u) throw E.notFound('No such user in the schools of this group');
    if (u.status !== 'active') throw E.conflict('This user is blocked. Unblock first.');
    const { rowCount } = await db.query(
      `INSERT INTO user_school (user_id, school_id, is_default)
       SELECT $1, $2, NOT EXISTS (SELECT 1 FROM user_school WHERE user_id = $1 AND is_active)
       ON CONFLICT (user_id, school_id) DO UPDATE SET is_active = true WHERE NOT user_school.is_active`, [u.id, req.ctx.schoolId]);
    if (!rowCount) throw E.conflict('User already works in this school');
    for (const r of roles) await db.query('INSERT INTO user_role (user_id, school_id, role_id) VALUES ($1,$2,$3) ON CONFLICT DO NOTHING', [u.id, req.ctx.schoolId, r.id]);
    await bumpPermVersion(db, req.ctx.schoolId);
    await audit(db, req, { action: 'link', entity: 'app_user', entityId: u.id, summary: `User ${u.username} given access to this school`, newData: { roles: roles.map((r) => r.name) } });
    return { ...u, roles };
  });
  res.status(201).json(out);
}));

// ----- Edit basic details -----
router.put('/users/:id', can('users', 'edit'), idParam, body(userBody), h(async (req, res) => {
  const out = await tx(async (db) => {
    const old = await getUser(db, req, true);
    guardOwnerTarget(req, old);
    await guardAccount(db, req, old);
    const b = req.body;
    const { rows: [u] } = await db.query(
      `UPDATE app_user SET full_name=$2, mobile=$3, email=$4, user_type=COALESCE($5,user_type) WHERE id=$1
       RETURNING id, username, full_name, mobile, email, user_type, status`, [req.id, b.full_name, b.mobile || null, b.email || null, b.user_type]);
    await audit(db, req, { action: 'update', entity: 'app_user', entityId: u.id, oldData: old, newData: u });
    return u;
  });
  res.json(out);
}));

// ----- Replace roles -----
router.put('/users/:id/roles', can('users', 'edit'), idParam, body(z.object({ role_ids: z.array(z.number().int().positive()) })), h(async (req, res) => {
  await tx(async (db) => {
    const u = await getUser(db, req, true);
    guardOwnerTarget(req, u);
    if (u.id === req.ctx.userId && !req.ctx.isOwner) throw E.forbidden('You cannot change your own roles');
    const { rows: before } = await db.query('SELECT role_id FROM user_role WHERE user_id = $1 AND school_id = $2', [u.id, req.ctx.schoolId]);
    const removed = before.map((r) => Number(r.role_id)).filter((id) => !req.body.role_ids.includes(id));
    await checkRoles(db, req, [...new Set([...req.body.role_ids, ...removed])]); // must be able to give AND take away
    await db.query('DELETE FROM user_role WHERE user_id = $1 AND school_id = $2', [u.id, req.ctx.schoolId]);
    for (const id of new Set(req.body.role_ids)) await db.query('INSERT INTO user_role (user_id, school_id, role_id) VALUES ($1,$2,$3)', [u.id, req.ctx.schoolId, id]);
    await assertOwnersRemain(db, await schoolsOfUser(db, u.id, req.ctx.schoolId));
    await bumpPermVersion(db, req.ctx.schoolId);
    await audit(db, req, { action: 'role_change', entity: 'app_user', entityId: u.id, summary: `Roles of ${u.username} changed`,
      oldData: before.map((r) => r.role_id), newData: req.body.role_ids });
  });
  res.json({ ok: true });
}));

// ----- Personal allow / deny on top of roles -----
router.put('/users/:id/overrides', can('users', 'edit'), idParam, body(z.object({
  overrides: z.array(z.object({ module: z.string(), action: z.string(), effect: z.enum(['allow', 'deny']), scope: z.enum(['all', 'assigned', 'own']).optional() })),
})), h(async (req, res) => {
  await tx(async (db) => {
    const u = await getUser(db, req, true);
    guardOwnerTarget(req, u);
    if (u.id === req.ctx.userId && !req.ctx.isOwner) throw E.forbidden('You cannot change your own permissions');
    const resolved = await resolvePermissions(db, req.body.overrides);
    assertCanGrant(req.ctx, resolved);  // allow AND deny both need the permission
    const { rows: before } = await db.query(
      `SELECT p.module_code AS module, p.action_code AS action, o.effect, o.scope FROM user_permission_override o JOIN permission p ON p.id = o.permission_id
       WHERE o.user_id = $1 AND o.school_id = $2`, [u.id, req.ctx.schoolId]);
    assertCanGrant(req.ctx, before);
    await db.query('DELETE FROM user_permission_override WHERE user_id = $1 AND school_id = $2', [u.id, req.ctx.schoolId]);
    for (const o of resolved) await db.query(
      'INSERT INTO user_permission_override (user_id, school_id, permission_id, effect, scope) VALUES ($1,$2,$3,$4,$5)',
      [u.id, req.ctx.schoolId, o.id, o.effect, o.scope]);
    await bumpPermVersion(db, req.ctx.schoolId);
    await audit(db, req, { action: 'permission_change', entity: 'app_user', entityId: u.id, summary: `Personal permissions of ${u.username} changed`,
      oldData: before, newData: req.body.overrides });
  });
  res.json({ ok: true });
}));

// ----- Reset password (admin) -----
router.post('/users/:id/reset-password', can('users', 'edit'), idParam, body(z.object({ new_password: z.string().optional() })), h(async (req, res) => {
  const pw = req.body.new_password || tempPassword();
  await checkPassword(req.ctx.schoolId, pw);
  await tx(async (db) => {
    const u = await getUser(db, req, true);
    guardOwnerTarget(req, u);
    await guardAccount(db, req, u);
    if (!req.ctx.isOwner) { // a reset gives the login away, so it is the same as giving all its permissions
      const { rows: [s] } = await db.query('SELECT perm_version FROM school WHERE id = $1', [req.ctx.schoolId]);
      const eff = await loadEffective(u.id, req.ctx.schoolId, s.perm_version);
      assertCanGrant(req.ctx, [...eff.perms].map(([k, scope]) => ({ module: k.split('.')[0], action: k.split('.')[1], scope })));
    }
    await db.query('UPDATE app_user SET password_hash=$2, must_change_password=true, failed_attempts=0, locked_until=NULL WHERE id=$1', [u.id, await bcrypt.hash(pw, 11)]);
    await revokeAllSessions(db, u.id);
    await audit(db, req, { action: 'password_reset', entity: 'app_user', entityId: u.id, summary: `Password reset for ${u.username}` });
  });
  res.json({ ok: true, temporary_password: req.body.new_password ? undefined : pw });
}));

// ----- Block / unblock (works immediately, all devices logged out) -----
for (const [path, status] of [['block', 'blocked'], ['unblock', 'active']]) {
  router.post(`/users/:id/${path}`, can('users', 'edit'), idParam, h(async (req, res) => {
    await tx(async (db) => {
      const u = await getUser(db, req, true);
      guardOwnerTarget(req, u);
      if (u.id === req.ctx.userId) throw E.bad('You cannot block yourself');
      await guardAccount(db, req, u);
      await db.query('UPDATE app_user SET status = $2, failed_attempts = 0, locked_until = NULL WHERE id = $1', [u.id, status]);
      if (status === 'blocked') {
        await revokeAllSessions(db, u.id);
        await assertOwnersRemain(db, await schoolsOfUser(db, u.id, req.ctx.schoolId));
      }
      await audit(db, req, { action: path, entity: 'app_user', entityId: u.id, summary: `${u.username} ${status}` });
    });
    res.json({ ok: true });
  }));
}

// ----- Remove from school (record is kept for history) -----
router.delete('/users/:id', can('users', 'delete'), idParam, h(async (req, res) => {
  await tx(async (db) => {
    const u = await getUser(db, req, true);
    guardOwnerTarget(req, u);
    if (u.id === req.ctx.userId) throw E.bad('You cannot remove yourself');
    await db.query('UPDATE user_school SET is_active = false WHERE user_id = $1 AND school_id = $2', [u.id, req.ctx.schoolId]);
    await db.query('DELETE FROM user_role WHERE user_id = $1 AND school_id = $2', [u.id, req.ctx.schoolId]);
    const { rows: [{ n }] } = await db.query(`SELECT (SELECT count(*) FROM user_school WHERE user_id = $1 AND is_active)::int
      + (SELECT count(*) FROM organization_admin WHERE user_id = $1)::int AS n`, [u.id]);
    if (!n) { await db.query("UPDATE app_user SET status = 'blocked' WHERE id = $1", [u.id]); await revokeAllSessions(db, u.id); }
    await assertOwnersRemain(db, await schoolsOfUser(db, u.id, req.ctx.schoolId));
    await bumpPermVersion(db, req.ctx.schoolId);
    await audit(db, req, { action: 'delete', entity: 'app_user', entityId: u.id, summary: `${u.username} removed from school`, oldData: u });
  });
  res.json({ ok: true });
}));

// ----- Classes given to a teacher in this session: permission scope "assigned" uses this -----
router.get('/users/:id/classes', can('users', 'view'), idParam, h(async (req, res) => {
  await getUser({ query: q }, req);
  const { rows } = await q('SELECT class_id, section_id FROM user_class WHERE user_id = $1 AND school_id = $2 AND session_id = $3 ORDER BY id', [req.id, req.ctx.schoolId, req.ctx.sessionId]);
  res.json(rows);
}));
router.put('/users/:id/classes', can('users', 'edit'), requireOpenSession, idParam, body(z.object({
  classes: z.array(z.object({ class_id: z.number().int().positive(), section_id: z.number().int().positive().nullable().default(null) })).max(100) })), h(async (req, res) => {
  if (!req.ctx.sessionId) throw E.bad('Create an academic session first');
  await tx(async (db) => {
    const u = await getUser(db, req, true), scope = M.scopeOfReq(req);
    if (u.id === req.ctx.userId && !req.ctx.isOwner) throw E.forbidden('You cannot change your own classes');
    const { rows: old } = await db.query('DELETE FROM user_class WHERE user_id = $1 AND school_id = $2 AND session_id = $3 RETURNING class_id, section_id', [u.id, req.ctx.schoolId, req.ctx.sessionId]);
    for (const c of req.body.classes) {
      await M.mustItem(db, scope, 'class', c.class_id, 'Class');
      if (c.section_id) await M.mustItem(db, scope, 'section', c.section_id, 'Section');
      await db.query('INSERT INTO user_class (school_id, session_id, user_id, class_id, section_id) VALUES ($1,$2,$3,$4,$5) ON CONFLICT DO NOTHING', [req.ctx.schoolId, req.ctx.sessionId, u.id, c.class_id, c.section_id]);
    }
    await audit(db, req, { action: 'class_change', entity: 'app_user', entityId: u.id, summary: `Classes of ${u.username} changed`, oldData: old, newData: req.body.classes });
  });
  res.json({ ok: true });
}));

module.exports = router;
