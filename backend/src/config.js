require('dotenv').config({ quiet: true });

function required(name, fallback) {
  const v = process.env[name] ?? fallback;
  if (v === undefined || v === '') throw new Error(`Missing required env var ${name}`);
  return v;
}

const env = process.env.NODE_ENV || 'development';

module.exports = {
  env,
  isTest: env === 'test',
  port: Number(process.env.PORT || 4110),
  databaseUrl: required('DATABASE_URL', 'postgres://tripsphere:tripsphere@localhost:5442/tripsphere'),
  redisUrl: process.env.REDIS_URL || 'redis://localhost:6389',
  pricingServiceUrl: process.env.PRICING_SERVICE_URL || 'http://localhost:8110',
  pricingTimeoutMs: Number(process.env.PRICING_TIMEOUT_MS || 2000),
  jwt: {
    accessSecret: required('JWT_ACCESS_SECRET', env === 'production' ? undefined : 'dev-access-secret-change-me'),
    refreshSecret: required('JWT_REFRESH_SECRET', env === 'production' ? undefined : 'dev-refresh-secret-change-me'),
    accessTtl: process.env.JWT_ACCESS_TTL || '15m',
    refreshTtlDays: Number(process.env.JWT_REFRESH_TTL_DAYS || 7),
  },
  holdTtlMinutes: Number(process.env.HOLD_TTL_MINUTES || 10),
  paymentWebhookSecret: required('PAYMENT_WEBHOOK_SECRET', env === 'production' ? undefined : 'whsec_dev_mockpay'),
  corsOrigins: (process.env.CORS_ORIGINS || 'http://localhost:3110').split(',').map((s) => s.trim()),
  cookieSecure: process.env.COOKIE_SECURE === 'true',
  searchCacheTtlSec: Number(process.env.SEARCH_CACHE_TTL_SEC || 30),
  inventoryProviderUrl: process.env.INVENTORY_PROVIDER_URL || '', // empty = in-process mock
  logLevel: process.env.LOG_LEVEL || (env === 'test' ? 'silent' : 'info'),
};
