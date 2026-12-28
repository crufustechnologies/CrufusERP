/**
 * Roles & permissions – fully controlled by the school.
 *  - School creates / renames / copies / switches off / deletes roles
 *  - School ticks which module + action each role gets, and the scope
 *  - "School Admin" (owner) role always has everything and cannot be touched
 *  - Nobody can give a permission they do not have themselves
 */
const router = require('express').Router();
const { z } = require('zod');
const { q, tx } = require('../db');
const { E, h } = require('../lib/errors');
const { body, idParam } = require('../middleware/validate');
const { can, canAny } = require('../middleware/auth');
const { audit } = require('../lib/audit');
const { bumpPermVersion, resolvePermissions, assertCanGrant } = require('../lib/permissions');

const permItem = z.object({ module: z.string(), action: z.string(), scope: z.enum(['all', 'assigned', 'own']).optional() });
const roleBody = z.object({
  name: z.string().trim().min(2).max(60), name_hi: z.string().trim().max(60).optional().nullable(),
  description: z.string().trim().max(300).optional().nullable(), is_active: z.boolean().optional(),
  sort_order: z.number().int().optional(),
});

// ----- Permission catalogue for the role screen (tick-box matrix) -----
router.get('/permissions/catalogue', canAny(['roles', 'view'], ['users', 'view']), h(async (req, res) => {
  const { rows: mods } = await q(
    `SELECT m.code, m.module_no, m.parent_code, m.name_en, m.name_hi, m.sort_order FROM app_module m
     LEFT JOIN school_module sm ON sm.school_id = $1 AND sm.module_code = m.code
     WHERE m.is_active AND COALESCE(sm.is_enabled, true) ORDER BY m.sort_order`, [req.ctx.schoolId]);
  const { rows: perms } = await q(
    `SELECT p.id, p.module_code, p.action_code, p.supports_scope, a.name_en, a.name_hi FROM permission p
     JOIN app_action a ON a.code = p.action_code ORDER BY a.sort_order`);
  const { rows: actions } = await q('SELECT code, name_en, name_hi FROM app_action ORDER BY sort_order');
  const tree = mods.map((m) => ({
    ...m,
    actions: perms.filter((p) => p.module_code === m.code)
      .map((p) => ({ action: p.action_code, name_en: p.name_en, name_hi: p.name_hi, supports_scope: p.supports_scope,
        can_grant: req.ctx.isOwner || req.ctx.perms.has(`${m.code}.${p.action_code}`) })),
  }));
  res.json({ actions, scopes: [
    { code: 'all', name_en: 'All records', name_hi: 'सभी रिकॉर्ड' },
    { code: 'assigned', name_en: 'Assigned classes / sections only', name_hi: 'केवल दी गई कक्षाएँ / सेक्शन' },
    { code: 'own', name_en: 'Own records only', name_hi: 'केवल अपने रिकॉर्ड' }], modules: tree });
}));

// ----- List -----
router.get('/roles', can('roles', 'view'), h(async (req, res) => {
  const { rows } = await q(
    `SELECT r.id, r.name, r.name_hi, r.description, r.is_owner, r.is_active, r.sort_order, r.created_at,
       (SELECT count(*)::int FROM user_role ur WHERE ur.role_id = r.id) AS user_count,
       (SELECT count(*)::int FROM role_permission rp WHERE rp.role_id = r.id) AS permission_count
     FROM role r WHERE r.school_id = $1 ORDER BY r.sort_order, r.name`, [req.ctx.schoolId]);
  res.json(rows);
}));

async function getRole(db, req, lock) {
  const { rows: [r] } = await db.query(`SELECT * FROM role WHERE id = $1 AND school_id = $2 ${lock ? 'FOR UPDATE' : ''}`, [req.id, req.ctx.schoolId]);
  if (!r) throw E.notFound('Role not found');
  return r;
}
async function rolePerms(db, roleId) {
  const { rows } = await db.query(
    `SELECT p.module_code AS module, p.action_code AS action, rp.scope FROM role_permission rp
     JOIN permission p ON p.id = rp.permission_id WHERE rp.role_id = $1 ORDER BY 1, 2`, [roleId]);
  return rows;
}

router.get('/roles/:id', can('roles', 'view'), idParam, h(async (req, res) => {
  const r = await getRole({ query: q }, req);
  const permissions = r.is_owner ? 'ALL' : await rolePerms({ query: q }, r.id);
  const { rows: users } = await q(
    `SELECT u.id, u.username, u.full_name, u.status FROM user_role ur JOIN app_user u ON u.id = ur.user_id WHERE ur.role_id = $1 ORDER BY u.full_name`, [r.id]);
  res.json({ ...r, permissions, users });
}));

// ----- Create (optionally copy permissions from another role) -----
router.post('/roles', can('roles', 'add'), body(roleBody.extend({
  permissions: z.array(permItem).optional(), copy_from_role_id: z.number().int().positive().optional(),
})), h(async (req, res) => {
  const out = await tx(async (db) => {
    let list = req.body.permissions || [];
    if (req.body.copy_from_role_id) {
      const { rows: [src] } = await db.query('SELECT id, is_owner FROM role WHERE id = $1 AND school_id = $2', [req.body.copy_from_role_id, req.ctx.schoolId]);
      if (!src) throw E.bad('Role to copy not found');
      if (src.is_owner) throw E.bad('School Admin role cannot be copied');
      list = await rolePerms(db, src.id);
    }
    const resolved = await resolvePermissions(db, list);
    assertCanGrant(req.ctx, resolved);
    const { rows: [r] } = await db.query(
      `INSERT INTO role (school_id, name, name_hi, description, is_active, sort_order, created_by)
       VALUES ($1,$2,$3,$4,COALESCE($5,true),COALESCE($6,100),$7) RETURNING *`,
      [req.ctx.schoolId, req.body.name, req.body.name_hi, req.body.description, req.body.is_active, req.body.sort_order, req.ctx.userId]);
    if (resolved.length) await db.query(
      `INSERT INTO role_permission (role_id, permission_id, scope) SELECT $1, x.id, x.scope FROM unnest($2::bigint[], $3::text[]) x(id, scope)`,
      [r.id, resolved.map((p) => p.id), resolved.map((p) => p.scope)]);
    await bumpPermVersion(db, req.ctx.schoolId);
    await audit(db, req, { action: 'create', entity: 'role', entityId: r.id, summary: `Role "${r.name}" created`, newData: { role: r, permissions: list } });
    return { ...r, permission_count: resolved.length };
  });
  res.status(201).json(out);
}));

// ----- Edit name / description / active -----
router.put('/roles/:id', can('roles', 'edit'), idParam, body(roleBody), h(async (req, res) => {
  const out = await tx(async (db) => {
    const old = await getRole(db, req, true);
    if (old.is_owner && req.body.is_active === false) throw E.forbidden('School Admin role cannot be switched off');
    const { rows: [r] } = await db.query(
      `UPDATE role SET name=$2, name_hi=$3, description=$4, is_active=COALESCE($5,is_active), sort_order=COALESCE($6,sort_order) WHERE id=$1 RETURNING *`,
      [req.id, req.body.name, req.body.name_hi, req.body.description, req.body.is_active, req.body.sort_order]);
    if (old.is_active !== r.is_active) await bumpPermVersion(db, req.ctx.schoolId);
    await audit(db, req, { action: 'update', entity: 'role', entityId: r.id, oldData: old, newData: r });
    return r;
  });
  res.json(out);
}));

// ----- Replace the full permission set of a role -----
router.put('/roles/:id/permissions', can('roles', 'edit'), idParam, body(z.object({ permissions: z.array(permItem) })), h(async (req, res) => {
  const out = await tx(async (db) => {
    const r = await getRole(db, req, true);
    if (r.is_owner) throw E.forbidden('School Admin always has every permission');
    // Own role: a non-owner cannot change the role they themselves hold (prevents self-upgrade / lock-out)
    if (!req.ctx.isOwner) {
      const { rows: [mine] } = await db.query('SELECT 1 FROM user_role WHERE user_id = $1 AND role_id = $2', [req.ctx.userId, r.id]);
      if (mine) throw E.forbidden('You cannot change the permissions of your own role');
    }
    const before = await rolePerms(db, r.id);
    const resolved = await resolvePermissions(db, req.body.permissions);
    // Must be allowed to give every NEW permission, and to remove every dropped one
    const key = (p) => `${p.module}.${p.action}:${p.scope || 'all'}`;
    const beforeKeys = new Set(before.map(key));
    assertCanGrant(req.ctx, resolved.filter((p) => !beforeKeys.has(key(p))));
    const afterKeys = new Set(resolved.map(key));
    assertCanGrant(req.ctx, before.filter((p) => !afterKeys.has(key(p))));

    await db.query('DELETE FROM role_permission WHERE role_id = $1', [r.id]);
    if (resolved.length) await db.query(
      `INSERT INTO role_permission (role_id, permission_id, scope) SELECT $1, x.id, x.scope FROM unnest($2::bigint[], $3::text[]) x(id, scope)
       ON CONFLICT (role_id, permission_id) DO UPDATE SET scope = EXCLUDED.scope`,
      [r.id, resolved.map((p) => p.id), resolved.map((p) => p.scope)]);
    await bumpPermVersion(db, req.ctx.schoolId);
    await audit(db, req, { action: 'permission_change', entity: 'role', entityId: r.id, summary: `Permissions of "${r.name}" changed`,
      oldData: before, newData: resolved.map(({ module, action, scope }) => ({ module, action, scope })) });
    return { ok: true, permission_count: resolved.length };
  });
  res.json(out);
}));

// ----- Delete -----
router.delete('/roles/:id', can('roles', 'delete'), idParam, h(async (req, res) => {
  await tx(async (db) => {
    const r = await getRole(db, req, true);
    if (r.is_owner) throw E.forbidden('School Admin role cannot be deleted');
    const { rows: [{ n }] } = await db.query('SELECT count(*)::int AS n FROM user_role WHERE role_id = $1', [r.id]);
    if (n) throw E.conflict(`${n} user(s) have this role. Move them to another role or switch the role off.`);
    const before = await rolePerms(db, r.id);
    assertCanGrant(req.ctx, before);
    await db.query('DELETE FROM role WHERE id = $1', [r.id]);
    await bumpPermVersion(db, req.ctx.schoolId);
    await audit(db, req, { action: 'delete', entity: 'role', entityId: r.id, summary: `Role "${r.name}" deleted`, oldData: { role: r, permissions: before } });
  });
  res.json({ ok: true });
}));

module.exports = router;
