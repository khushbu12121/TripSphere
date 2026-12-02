// Fresh schema + deterministic seed data in the dedicated test database before the suite.
module.exports = async () => {
  require('./setupEnv');
  const { seed } = require('../src/db/seed');
  const { pool } = require('../src/db/pool');
  const log = console.log; console.log = () => {};
  await seed();
  console.log = log;
  await pool.end();
};
