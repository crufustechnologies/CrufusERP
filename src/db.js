const { Pool, types } = require('pg');
// bigint ids -> JS numbers (safe up to 9 quadrillion rows)
types.setTypeParser(20, (v) => parseInt(v, 10));
const parseTextArray = types.getTypeParser(1009);
types.setTypeParser(1016, (v) => parseTextArray(v).map(Number)); // bigint[]
// 'date' columns stay plain text YYYY-MM-DD (a JS Date would shift one day on an Indian-time server)
types.setTypeParser(1082, (v) => v);
const { databaseUrl } = require('./config');
const pool = new Pool({ connectionString: databaseUrl, max: 15 });

/** Run fn(client) inside one transaction. Rolls back on any error. */
async function tx(fn) {
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    const out = await fn(client);
    await client.query('COMMIT');
    return out;
  } catch (e) {
    await client.query('ROLLBACK').catch(() => {});
    throw e;
  } finally {
    client.release();
  }
}
const q = (text, params) => pool.query(text, params);
module.exports = { pool, tx, q };
