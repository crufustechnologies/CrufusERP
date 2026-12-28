/** Make one existing user School Admin of several schools of a client, all or nothing. Must run inside tx(). */
const { E } = require('./errors');
const { audit } = require('./audit');
const { bumpPermVersion } = require('./permissions');

/**
 * Lock order: client -> user -> schools (by id). The other routes use the same order,
 * so two requests at the same time wait for each other instead of clashing.
 */
async function assignSchoolAdmin(db, req, organizationId, userId, schoolIds) {
  const { rows: [org] } = await db.query('SELECT id, name, is_active FROM organization WHERE id = $1 FOR UPDATE', [organizationId]);
  if (!org) throw E.notFound('Client not found');
  if (!org.is_active) throw E.conflict('Client is switched off');
  if (!req.ctx.isPlatformAdmin) { // the caller could have been removed after the login check; removing takes the same lock
    const { rowCount } = await db.query('SELECT 1 FROM organization_admin WHERE organization_id = $1 AND user_id = $2', [org.id, req.ctx.userId]);
    if (!rowCount) throw E.forbidden('Group Admin only');
  }

  // Same rule as "link user": only people who already work in this client. Others look the same as "does not exist".
  const { rows: [u] } = await db.query(
    `SELECT u.id, u.username, u.full_name, u.status FROM app_user u
     WHERE u.id = $1 AND u.user_type = 'staff' AND NOT u.is_platform_admin
       AND (EXISTS (SELECT 1 FROM user_school us JOIN school s ON s.id = us.school_id WHERE us.user_id = u.id AND us.is_active AND s.organization_id = $2)
         OR EXISTS (SELECT 1 FROM organization_admin oa WHERE oa.user_id = u.id AND oa.organization_id = $2))
     FOR UPDATE OF u`, [userId, org.id]);
  if (!u) throw E.notFound('No such staff user in the schools of this group');
  if (u.status !== 'active') throw E.conflict('This user is blocked. Unblock first.', { reason: 'USER_BLOCKED' });

  const ids = [...new Set(schoolIds)].sort((a, b) => a - b);
  const { rows: schools } = await db.query(
    'SELECT id, code, name, is_active FROM school WHERE id = ANY($1::bigint[]) AND organization_id = $2 ORDER BY id FOR UPDATE', [ids, org.id]);
  const found = new Map(schools.map((s) => [s.id, s]));
  const { rows: links } = await db.query('SELECT school_id, is_active FROM user_school WHERE user_id = $1', [u.id]);
  const { rows: owners } = await db.query(
    `SELECT r.id, r.school_id, EXISTS (SELECT 1 FROM user_role ur WHERE ur.user_id = $2 AND ur.school_id = r.school_id AND ur.role_id = r.id) AS has
     FROM role r WHERE r.school_id = ANY($1::bigint[]) AND r.is_owner AND r.is_active`, [ids, u.id]);

  const problems = ids.flatMap((id) => {
    const s = found.get(id);
    if (!s) return [{ school_id: id, reason: 'SCHOOL_NOT_IN_GROUP' }];
    if (!s.is_active) return [{ school_id: id, school_name: s.name, reason: 'SCHOOL_INACTIVE' }];
    if (links.some((l) => l.school_id === id && !l.is_active)) return [{ school_id: id, school_name: s.name, reason: 'MEMBERSHIP_INACTIVE' }];
    if (!owners.some((r) => r.school_id === id)) return [{ school_id: id, school_name: s.name, reason: 'OWNER_ROLE_MISSING' }];
    return [];
  });
  if (problems.some((p) => p.reason === 'SCHOOL_NOT_IN_GROUP')) throw E.notFound('School not found in this group', { schools: problems });
  if (problems.length) throw E.conflict('Nothing was assigned. Some selected schools cannot be used.', { schools: problems });

  const assigned = [], already = [];
  let hasActive = links.some((l) => l.is_active);
  for (const s of schools) {
    const role = owners.find((r) => r.school_id === s.id), brief = { school_id: s.id, code: s.code, name: s.name };
    if (role.has) { already.push(brief); continue; }
    const isNew = !links.some((l) => l.school_id === s.id);
    if (isNew) { await db.query('INSERT INTO user_school (user_id, school_id, is_default) VALUES ($1,$2,$3)', [u.id, s.id, !hasActive]); hasActive = true; }
    await db.query('INSERT INTO user_role (user_id, school_id, role_id) VALUES ($1,$2,$3)', [u.id, s.id, role.id]); // other roles stay
    await bumpPermVersion(db, s.id);
    await audit(db, req, { schoolId: s.id, organizationId: org.id, action: 'school_admin_assign', entity: 'app_user', entityId: u.id,
      summary: `${u.username} made School Admin of ${s.name}`, newData: { user_id: u.id, school_id: s.id, role_id: role.id, membership_created: isNew } });
    assigned.push(brief);
  }
  return { user: { id: u.id, username: u.username, full_name: u.full_name }, assigned, already_assigned: already };
}
module.exports = { assignSchoolAdmin };
