// Aadhaar numbers are kept out of the log (last 4 digits only)
const mask = (k, v) => (SECRET_KEYS.includes(k) ? '***' : /aadhaar/i.test(k) && typeof v === 'string' && v.length > 4 ? `XXXXXXXX${v.slice(-4)}` : undefined);
const SECRET_KEYS = ['password', 'password_hash', 'token_hash', 'new_password', 'old_password'];
function clean(obj) {
  if (!obj || typeof obj !== 'object') return obj ?? null;
  const out = Array.isArray(obj) ? [] : {};
  for (const [k, v] of Object.entries(obj)) out[k] = mask(k, v) ?? (v && typeof v === 'object' && !(v instanceof Date) ? clean(v) : v);
  return out;
}
/**
 * Write one activity log row. Pass the transaction client so the log is saved
 * only if the change itself is saved.
 */
async function audit(db, req, { action, entity = null, entityId = null, summary = null, oldData = null, newData = null, schoolId, userId, organizationId = null }) {
  const ctx = req?.ctx || {};
  const school = schoolId !== undefined ? schoolId : ctx.schoolId ?? null;   // pass schoolId: null for client-level work
  const session = school && school === ctx.schoolId ? ctx.sessionId ?? null : null; // never another school's session
  await db.query(
    `INSERT INTO activity_log (school_id, session_id, user_id, action, entity, entity_id, summary, old_data, new_data, ip, user_agent, organization_id)
     VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12)`,
    [school, session, userId ?? ctx.userId ?? null, action, entity,
     entityId == null ? null : String(entityId), summary, JSON.stringify(clean(oldData)), JSON.stringify(clean(newData)),
     req?.ip ?? null, req?.get ? (req.get('user-agent') || '').slice(0, 300) : null, organizationId]
  );
}
module.exports = { audit, clean };
