const { Pool, types } = require('pg');
const config = require('../config');
const logger = require('../lib/logger');

// Keep NUMERIC as strings (exact money) and DATE as 'YYYY-MM-DD' (no TZ shifting)
types.setTypeParser(1700, (v) => v);
types.setTypeParser(1082, (v) => v);
types.setTypeParser(20, (v) => Number(v)); // bigint counts

const pool = new Pool({ connectionString: config.databaseUrl, max: Number(process.env.PG_POOL_MAX || 15) });
pool.on('error', (err) => logger.error({ err }, 'Unexpected PG pool error'));

const query = (text, params) => pool.query(text, params);

// Runs fn(client) inside a transaction. Retries on serialization failure / deadlock.
async function withTransaction(fn, { retries = 2 } = {}) {
  for (let attempt = 0; ; attempt++) {
    const client = await pool.connect();
    try {
      await client.query('BEGIN');
      const result = await fn(client);
      await client.query('COMMIT');
      return result;
    } catch (err) {
      await client.query('ROLLBACK').catch(() => {});
      if ((err.code === '40001' || err.code === '40P01') && attempt < retries) {
        logger.warn({ code: err.code, attempt }, 'Retrying transaction');
        continue;
      }
      throw err;
    } finally {
      client.release();
    }
  }
}

module.exports = { pool, query, withTransaction };
