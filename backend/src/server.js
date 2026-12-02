const config = require('./config');
const logger = require('./lib/logger');
const createApp = require('./app');
const migrate = require('./db/migrate');
const { pool } = require('./db/pool');
const cache = require('./lib/cache');
const booking = require('./services/booking');

async function main() {
  if (process.env.RUN_MIGRATIONS !== 'false') await migrate();
  const app = createApp();
  cache.ping(); // open the Redis connection early (cache is optional)
  const server = app.listen(config.port, () => logger.info({ port: config.port }, 'TripSphere API listening'));

  // Lightweight in-process sweeper as a safety net (the dedicated worker does the same; SKIP LOCKED makes both safe).
  const sweeper = process.env.IN_PROCESS_SWEEPER === 'false' ? null : setInterval(() => booking.expireHolds().catch((e) => logger.error({ err: e.message }, 'hold sweep failed')), 30000);

  const shutdown = (signal) => {
    logger.info({ signal }, 'Shutting down gracefully');
    if (sweeper) clearInterval(sweeper);
    server.close(async () => {
      await Promise.allSettled([pool.end(), cache.close()]);
      process.exit(0);
    });
    setTimeout(() => process.exit(1), 10000).unref();
  };
  process.on('SIGTERM', shutdown);
  process.on('SIGINT', shutdown);
}

main().catch((err) => { logger.error({ err }, 'Failed to start'); process.exit(1); });
