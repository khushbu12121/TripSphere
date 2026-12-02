const Redis = require('ioredis');
const config = require('../config');
const logger = require('./logger');

// Redis is an optimisation only: every call degrades gracefully if Redis is unavailable.
let client = null;
let healthy = false;

function getClient() {
  if (client || config.isTest && process.env.DISABLE_REDIS === 'true') return client;
  client = new Redis(config.redisUrl, { lazyConnect: false, maxRetriesPerRequest: 1, enableOfflineQueue: false, connectTimeout: 1500 });
  client.on('ready', () => { healthy = true; });
  client.on('error', (err) => { if (healthy) logger.warn({ err: err.message }, 'Redis unavailable, caching disabled'); healthy = false; });
  client.on('end', () => { healthy = false; });
  return client;
}

async function get(key) {
  const c = getClient();
  if (!c || !healthy) return null;
  try { const v = await c.get(key); return v ? JSON.parse(v) : null; } catch { return null; }
}
async function set(key, value, ttlSec) {
  const c = getClient();
  if (!c || !healthy) return;
  try { await c.set(key, JSON.stringify(value), 'EX', ttlSec); } catch { /* ignore */ }
}
async function delPattern(pattern) {
  const c = getClient();
  if (!c || !healthy) return;
  try {
    const stream = c.scanStream({ match: pattern, count: 200 });
    for await (const keys of stream) if (keys.length) await c.del(...keys);
  } catch { /* ignore */ }
}
async function ping() {
  const c = getClient();
  if (!c) return false;
  try { return (await c.ping()) === 'PONG'; } catch { return false; }
}
async function close() { if (client) { try { await client.quit(); } catch { /* */ } client = null; healthy = false; } }

module.exports = { get, set, delPattern, ping, close, isHealthy: () => healthy };
