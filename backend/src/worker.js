// Background worker: hold expiry, stale-payment reconciliation and e-mail outbox delivery.
// Every job is idempotent and safe to run on several replicas (FOR UPDATE SKIP LOCKED / conditional updates).
const logger = require('./lib/logger');
const { pool, query, withTransaction } = require('./db/pool');
const booking = require('./services/booking');
const mailer = require('./integrations/emailAdapter');

const INTERVAL_MS = Number(process.env.WORKER_INTERVAL_MS || 15000);
let running = true;

async function recordRun(job, status, details) {
  await query('INSERT INTO job_runs (job_name, status, details) VALUES ($1,$2,$3)', [job, status, details]).catch(() => {});
}

async function drainOutbox() {
  return withTransaction(async (db) => {
    const { rows } = await db.query(`SELECT * FROM email_outbox WHERE status = 'pending' AND attempts < 5 ORDER BY created_at LIMIT 25 FOR UPDATE SKIP LOCKED`);
    let sent = 0;
    for (const m of rows) {
      try {
        await mailer.send({ to: m.to_email, subject: m.subject, body: m.body });
        await db.query(`UPDATE email_outbox SET status = 'sent', sent_at = now(), attempts = attempts + 1 WHERE id = $1`, [m.id]);
        sent++;
      } catch (err) {
        await db.query(`UPDATE email_outbox SET attempts = attempts + 1, last_error = $2, status = CASE WHEN attempts + 1 >= 5 THEN 'failed' ELSE 'pending' END WHERE id = $1`, [m.id, err.message]);
      }
    }
    return { picked: rows.length, sent };
  });
}

async function tick() {
  for (const [name, fn] of [['expire_holds', () => booking.expireHolds()], ['reconcile_payments', () => booking.reconcileStalePayments()], ['email_outbox', drainOutbox]]) {
    try {
      const result = await fn();
      const meaningful = typeof result === 'number' ? result > 0 : result && result.picked > 0;
      if (meaningful) { await recordRun(name, 'succeeded', { result }); logger.info({ job: name, result }, 'job completed'); }
    } catch (err) {
      logger.error({ job: name, err: err.message }, 'job failed');
      await recordRun(name, 'failed', { error: err.message });
    }
  }
}

async function loop() {
  logger.info({ intervalMs: INTERVAL_MS }, 'TripSphere worker started');
  while (running) {
    await tick();
    await new Promise((r) => setTimeout(r, INTERVAL_MS));
  }
  await pool.end();
}

process.on('SIGTERM', () => { running = false; });
process.on('SIGINT', () => { running = false; });

if (require.main === module) loop();
module.exports = { tick, drainOutbox };
