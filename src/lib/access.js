/** Checks for people who work in more than one school, and for Group Admins */
const { E } = require('./errors');

/** Active admins of a school: School Admins + Group Admins of its client */
async function ownerCount(db, schoolId) {
  const { rows: [{ n }] } = await db.query(
    `SELECT count(*)::int AS n FROM (
       SELECT ur.user_id FROM user_role ur JOIN role r ON r.id = ur.role_id AND r.is_owner
         JOIN app_user u ON u.id = ur.user_id AND u.status = 'active'
         JOIN user_school us ON us.user_id = u.id AND us.school_id = ur.school_id AND us.is_active
       WHERE ur.school_id = $1
       UNION
       SELECT oa.user_id FROM organization_admin oa JOIN school s ON s.organization_id = oa.organization_id
         JOIN app_user u ON u.id = oa.user_id AND u.status = 'active' WHERE s.id = $1) x`, [schoolId]);
  return n;
}
async function assertOwnersRemain(db, schoolIds) {
  for (const id of schoolIds) {
    if (await ownerCount(db, id) === 0) {
      const { rows: [s] } = await db.query('SELECT name FROM school WHERE id = $1', [id]);
      throw E.conflict(`The school must keep at least one active School Admin (${s.name})`);
    }
  }
}
/** Schools where a change to this account can matter */
async function schoolsOfUser(db, userId, alsoSchoolId) {
  const { rows } = await db.query('SELECT school_id FROM user_school WHERE user_id = $1 AND is_active', [userId]);
  return [...new Set([alsoSchoolId, ...rows.map((r) => r.school_id)])];
}

/**
 * Password, mobile and block belong to the ACCOUNT, not to one school. If the
 * person also works elsewhere (or is a Group Admin), an admin of just one
 * school must not be able to take over the login and enter the other schools.
 */
async function guardAccount(db, req, u) {
  if (req.ctx.isPlatformAdmin || u.id === req.ctx.userId) return;
  const { rows: orgs } = await db.query('SELECT organization_id FROM organization_admin WHERE user_id = $1', [u.id]);
  if (orgs.some((o) => !req.ctx.orgIds.includes(o.organization_id))) throw E.forbidden('Only a Group Admin or CRUFUS can change a Group Admin');
  const { rows: others } = await db.query(
    `SELECT s.name, s.organization_id,
       EXISTS (SELECT 1 FROM user_role ur JOIN role r ON r.id = ur.role_id AND r.is_owner AND r.is_active
               JOIN user_school me ON me.user_id = ur.user_id AND me.school_id = ur.school_id AND me.is_active
               WHERE ur.user_id = $3 AND ur.school_id = s.id) AS i_am_admin
     FROM user_school us JOIN school s ON s.id = us.school_id WHERE us.user_id = $1 AND us.is_active AND s.id <> $2`,
    [u.id, req.ctx.schoolId, req.ctx.userId]);
  if (others.some((s) => !s.i_am_admin && !req.ctx.orgIds.includes(s.organization_id))) {
    throw E.forbidden('This user also works in another school. Ask the Group Admin, or only remove the user from this school.');
  }
}
module.exports = { ownerCount, assertOwnersRemain, schoolsOfUser, guardAccount };
