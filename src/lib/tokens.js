const crypto = require('crypto');
const jwt = require('jsonwebtoken');
const cfg = require('../config');

const sha256 = (s) => crypto.createHash('sha256').update(s).digest('hex');

function signAccess(userId, schoolId) {
  return jwt.sign({ sub: String(userId), sch: schoolId ? String(schoolId) : null, typ: 'access', ms: Date.now() },
    cfg.jwtSecret, { expiresIn: `${cfg.accessMinutes}m` });
}
function verifyAccess(token) {
  const p = jwt.verify(token, cfg.jwtSecret);
  if (p.typ !== 'access') throw new Error('wrong token type');
  return p;
}
/** Create refresh token, store only its hash */
async function issueRefresh(db, req, userId, schoolId, hours) {
  const raw = crypto.randomBytes(48).toString('base64url');
  await db.query(
    `INSERT INTO user_login_session (user_id, school_id, token_hash, ip, user_agent, expires_at)
     VALUES ($1,$2,$3,$4,$5, now() + make_interval(hours => $6))`,
    [userId, schoolId, sha256(raw), req.ip, (req.get('user-agent') || '').slice(0, 300), hours || cfg.refreshHours]);
  return raw;
}
// Same clock and milliseconds as signAccess: a token made in the same second just before is refused too
async function revokeAllSessions(db, userId) {
  await db.query('UPDATE user_login_session SET revoked_at = now() WHERE user_id = $1 AND revoked_at IS NULL', [userId]);
  await db.query('UPDATE app_user SET tokens_valid_after = $2 WHERE id = $1', [userId, new Date()]);
}
module.exports = { sha256, signAccess, verifyAccess, issueRefresh, revokeAllSessions };
