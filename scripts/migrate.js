/** Runs db/migrations/*.sql once each (tracked in schema_migrations), then db/seeds/*.sql every time. */
const fs = require('fs');
const path = require('path');
const { pool } = require('../src/db');
(async () => {
  const c = await pool.connect();
  try {
    await c.query('CREATE TABLE IF NOT EXISTS schema_migrations (name text PRIMARY KEY, run_at timestamptz NOT NULL DEFAULT now())');
    const dir = path.join(__dirname, '..', 'db', 'migrations');
    for (const f of fs.readdirSync(dir).filter((f) => f.endsWith('.sql')).sort()) {
      const { rows } = await c.query('SELECT 1 FROM schema_migrations WHERE name = $1', [f]);
      if (rows.length) continue;
      await c.query('BEGIN');
      try { await c.query(fs.readFileSync(path.join(dir, f), 'utf8')); await c.query('INSERT INTO schema_migrations (name) VALUES ($1)', [f]); await c.query('COMMIT'); console.log('migrated', f); }
      catch (e) { await c.query('ROLLBACK'); throw new Error(`${f}: ${e.message}`); }
    }
    const sdir = path.join(__dirname, '..', 'db', 'seeds');
    for (const f of fs.readdirSync(sdir).filter((f) => f.endsWith('.sql')).sort()) { await c.query(fs.readFileSync(path.join(sdir, f), 'utf8')); console.log('seeded', f); }
  } finally { c.release(); await pool.end(); }
})().catch((e) => { console.error(e.message); process.exit(1); });
