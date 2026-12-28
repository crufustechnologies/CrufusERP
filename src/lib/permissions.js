/**
 * Effective permissions of a user inside one school.
 *
 *  1. Platform admin (CRUFUS support), a Group Admin of the school's client,
 *     or a user holding the school's owner role ("School Admin")
 *     -> every permission of every enabled module.
 *  2. Otherwise: union of all active roles of the user in that school.
 *     If two roles give the same permission, the wider scope wins
 *     (all > assigned > own).
 *  3. Personal overrides: "deny" removes, "allow" adds.
 *  4. Modules switched off for the school are removed.
 *  5. Student login: when the student is not active (TC, suspended, passed out ...)
 *     only the app's home page (it shows the reason) and what the school allows for that status stay open.
 *
 * Result: Map  "module.action" -> scope
 */
const { q } = require('../db');

const SCOPE_RANK = { own: 1, assigned: 2, all: 3 };
const wider = (a, b) => (!a ? b : SCOPE_RANK[b] > SCOPE_RANK[a] ? b : a);

const cache = new Map(); // key userId:schoolId -> { version, isOwner, perms }

async function loadEffective(userId, schoolId, permVersion, isPlatformAdmin) {
  const key = `${userId}:${schoolId}`;
  const hit = cache.get(key);
  if (hit && hit.version === permVersion) return hit;

  const enabledSql = `
    SELECT p.id, p.module_code, p.action_code FROM permission p
    JOIN app_module m ON m.code = p.module_code AND m.is_active
    LEFT JOIN school_module sm ON sm.school_id = $1 AND sm.module_code = p.module_code
    WHERE COALESCE(sm.is_enabled, true)`;

  const { rows: ownerRows } = await q(
    `SELECT 1 FROM user_role ur JOIN role r ON r.id = ur.role_id
     WHERE ur.user_id = $1 AND ur.school_id = $2 AND r.is_owner AND r.is_active
     UNION ALL
     SELECT 1 FROM organization_admin oa JOIN school s ON s.organization_id = oa.organization_id WHERE oa.user_id = $1 AND s.id = $2
     LIMIT 1`, [userId, schoolId]);
  const isOwner = isPlatformAdmin || ownerRows.length > 0;

  const perms = new Map();
  if (isOwner) {
    const { rows } = await q(enabledSql, [schoolId]);
    for (const r of rows) perms.set(`${r.module_code}.${r.action_code}`, 'all');
  } else {
    const { rows: enabled } = await q(enabledSql, [schoolId]);
    const enabledSet = new Set(enabled.map((r) => `${r.module_code}.${r.action_code}`));

    const { rows: fromRoles } = await q(
      `SELECT p.module_code, p.action_code, rp.scope
       FROM user_role ur
       JOIN role r ON r.id = ur.role_id AND r.is_active AND r.school_id = ur.school_id
       JOIN role_permission rp ON rp.role_id = r.id
       JOIN permission p ON p.id = rp.permission_id
       WHERE ur.user_id = $1 AND ur.school_id = $2`, [userId, schoolId]);
    for (const r of fromRoles) {
      const k = `${r.module_code}.${r.action_code}`;
      perms.set(k, wider(perms.get(k), r.scope));
    }
    const { rows: overrides } = await q(
      `SELECT p.module_code, p.action_code, o.effect, o.scope
       FROM user_permission_override o JOIN permission p ON p.id = o.permission_id
       WHERE o.user_id = $1 AND o.school_id = $2`, [userId, schoolId]);
    for (const o of overrides) {
      const k = `${o.module_code}.${o.action_code}`;
      if (o.effect === 'deny') perms.delete(k); else perms.set(k, o.scope);
    }
    for (const k of [...perms.keys()]) if (!enabledSet.has(k)) perms.delete(k);
  }
  const { rows: [st] } = await q('SELECT status_code FROM student WHERE user_id = $1 AND school_id = $2', [userId, schoolId]);
  if (st && st.status_code !== 'active') {
    const { rows: [rule] } = await q('SELECT keep FROM student_status_rule WHERE school_id = $1 AND status_code = $2', [schoolId, st.status_code]); // what the school leaves open
    for (const k of [...perms.keys()]) if (k !== 'mobile_app.view' && !rule?.keep.includes(k)) perms.delete(k);
  }

  const out = { version: permVersion, isOwner, perms };
  cache.set(key, out);
  return out;
}

/** Call after ANY change to roles, role permissions, user roles, overrides or modules. */
async function bumpPermVersion(db, schoolId) {
  await db.query('UPDATE school SET perm_version = perm_version + 1 WHERE id = $1', [schoolId]);
}

/** Same, for every school of a client (Group Admin added / removed) */
async function bumpOrgPermVersion(db, organizationId) {
  await db.query('UPDATE school SET perm_version = perm_version + 1 WHERE organization_id = $1', [organizationId]);
}

/** Look up permission ids for a list of {module, action}. Throws on unknown pairs. */
async function resolvePermissions(db, list) {
  if (!list.length) return [];
  const { rows } = await db.query(
    `SELECT p.id, p.module_code, p.action_code, p.supports_scope FROM permission p
     JOIN unnest($1::text[], $2::text[]) AS x(m, a) ON x.m = p.module_code AND x.a = p.action_code`,
    [list.map((p) => p.module), list.map((p) => p.action)]);
  const byKey = new Map(rows.map((r) => [`${r.module_code}.${r.action_code}`, r]));
  const unknown = list.filter((p) => !byKey.has(`${p.module}.${p.action}`)).map((p) => `${p.module}.${p.action}`);
  if (unknown.length) {
    const { E } = require('./errors');
    throw E.bad('Unknown permission', { unknown });
  }
  return list.map((p) => {
    const r = byKey.get(`${p.module}.${p.action}`);
    return { ...p, id: r.id, scope: r.supports_scope ? (p.scope || 'all') : 'all' };
  });
}

/**
 * Privilege-escalation guard: nobody can give a permission (or a wider scope)
 * that they do not have themselves. School Admin can give anything.
 */
function assertCanGrant(ctx, list) {
  if (ctx.isOwner) return;
  const missing = list.filter((p) => {
    const mine = ctx.perms.get(`${p.module}.${p.action}`);
    return !mine || SCOPE_RANK[mine] < SCOPE_RANK[p.scope || 'all'];
  }).map((p) => `${p.module}.${p.action}`);
  if (missing.length) {
    const { E } = require('./errors');
    throw E.forbidden('You cannot give a permission you do not have', { missing });
  }
}

const clearCache = () => cache.clear();
module.exports = { loadEffective, bumpPermVersion, bumpOrgPermVersion, resolvePermissions, assertCanGrant, clearCache, SCOPE_RANK };
