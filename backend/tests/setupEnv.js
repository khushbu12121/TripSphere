const path = require('path');

process.env.NODE_ENV = 'test';

// Load the real local Docker credentials without exposing them.
require('dotenv').config({
  path: path.resolve(__dirname, '../../.env'),
  quiet: true,
});

const testDb = new URL('postgres://localhost:5442/tripsphere_test');
testDb.username = process.env.POSTGRES_USER || 'tripsphere';
testDb.password = process.env.POSTGRES_PASSWORD || 'tripsphere';

process.env.DATABASE_URL = process.env.TEST_DATABASE_URL || testDb.toString();
process.env.DISABLE_REDIS = 'true';
process.env.PRICING_SERVICE_URL = process.env.PRICING_SERVICE_URL || 'http://localhost:8110';
process.env.PRICING_TIMEOUT_MS = '800';
process.env.MOCKPAY_WEBHOOKS = 'false';
process.env.JWT_ACCESS_SECRET = 'test-access';
process.env.JWT_REFRESH_SECRET = 'test-refresh';
process.env.PAYMENT_WEBHOOK_SECRET = 'whsec_test';
process.env.LOG_LEVEL = 'silent';