/** One time: create the CRUFUS support login.  node scripts/create-platform-admin.js <username> <password> "<Full name>" */
const bcrypt = require('bcryptjs');
const { pool } = require('../src/db');
(async () => {
  const [username, password, name = 'KC Group Support'] = process.argv.slice(2);
  if (!username || !password || password.length < 10) { console.log('Usage: node scripts/create-platform-admin.js <username> <password(min 10)> "<Full name>"'); process.exit(1); }
  await pool.query(`INSERT INTO app_user (username, full_name, password_hash, user_type, is_platform_admin, must_change_password)
    VALUES ($1,$2,$3,'platform',true,false)`, [username, name, await bcrypt.hash(password, 11)]);
  console.log('Platform admin created:', username);
  await pool.end();
})().catch((e) => { console.error(e.message); process.exit(1); });
