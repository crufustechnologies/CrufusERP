require('dotenv').config();
const need = (k) => { if (!process.env[k]) throw new Error(`Missing env ${k}`); return process.env[k]; };
module.exports = {
  port: Number(process.env.PORT || 4000),
  databaseUrl: need('DATABASE_URL'),
  jwtSecret: need('JWT_SECRET'),
  accessMinutes: Number(process.env.ACCESS_TOKEN_MINUTES || 15),
  refreshHours: Number(process.env.REFRESH_TOKEN_HOURS || 12),
  corsOrigin: (process.env.CORS_ORIGIN || '').split(',').filter(Boolean),
  maxFailedLogins: Number(process.env.MAX_FAILED_LOGINS || 5),
  uploadDir: require('path').resolve(process.env.UPLOAD_DIR || './uploads'),
  lockMinutes: Number(process.env.LOCK_MINUTES || 15),
};
