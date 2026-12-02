const express = require('express');
const helmet = require('helmet');
const cors = require('cors');
const cookieParser = require('cookie-parser');
const pinoHttp = require('pino-http');
const path = require('path');
const fs = require('fs');
const YAML = require('yaml');
const swaggerUi = require('swagger-ui-express');
const rateLimit = require('express-rate-limit');

const config = require('./config');
const logger = require('./lib/logger');
const { pool } = require('./db/pool');
const cache = require('./lib/cache');
const requestId = require('./middleware/requestId');
const metrics = require('./middleware/metrics');
const errorHandler = require('./middleware/errorHandler');
const pricingClient = require('./integrations/pricingClient');

const auth = require('./modules/auth');
const users = require('./modules/users');
const catalog = require('./modules/catalog');
const bookings = require('./modules/bookings');
const itineraries = require('./modules/itineraries');
const notifications = require('./modules/notifications');
const manager = require('./modules/manager');
const staff = require('./modules/staff');

const WEBHOOK_PATH = '/api/v1/payments/webhook';

function createApp() {
  const app = express();
  app.disable('x-powered-by');
  app.set('trust proxy', 1);
  app.use(requestId);
  app.use(pinoHttp({ logger, genReqId: (req) => req.id, autoLogging: { ignore: (req) => req.url.startsWith('/health') }, customProps: (req) => ({ requestId: req.id }),
    serializers: { req: (r) => ({ method: r.method, url: r.url }), res: (r) => ({ statusCode: r.statusCode }) } }));
  app.use(helmet({ contentSecurityPolicy: false }));
  app.use(cors({ origin: config.corsOrigins, credentials: true }));
  app.use(cookieParser());
  const json = express.json({ limit: '200kb' });
  app.use((req, res, next) => (req.path === WEBHOOK_PATH ? next() : json(req, res, next)));
  app.use(metrics.middleware);
  app.use('/api/', rateLimit({ windowMs: 60 * 1000, limit: config.isTest ? 100000 : 600, standardHeaders: 'draft-7', legacyHeaders: false }));

  // ── health & observability ──
  app.get('/health', (_req, res) => res.json({ status: 'ok', service: 'tripsphere-api' }));
  app.get('/health/ready', async (_req, res) => {
    const [db, redis, pricing] = await Promise.all([
      pool.query('SELECT 1').then(() => true).catch(() => false),
      cache.ping(),
      pricingClient.health(),
    ]);
    // Redis and the pricing service are degradable dependencies; only the database gates readiness.
    res.status(db ? 200 : 503).json({ status: db ? 'ready' : 'not_ready', checks: { database: db, redis, pricingService: pricing } });
  });
  app.get('/metrics', (_req, res) => res.type('text/plain').send(metrics.render()));

  // ── API docs ──
  const spec = YAML.parse(fs.readFileSync(path.join(__dirname, 'docs', 'openapi.yaml'), 'utf8'));
  app.get('/api/docs.json', (_req, res) => res.json(spec));
  app.use('/api/docs', swaggerUi.serve, swaggerUi.setup(spec, { customSiteTitle: 'TripSphere API' }));

  // ── v1 routes ──
  const v1 = express.Router();
  v1.use('/auth', auth.router);
  v1.use('/users', users);
  v1.use('/', catalog.router);
  v1.use('/holds', bookings.holds);
  v1.use('/reservations', bookings.reservations);
  v1.use('/payments', bookings.payments);
  v1.use('/itineraries', itineraries);
  v1.use('/notifications', notifications);
  v1.use('/manager', manager);
  v1.use('/support', staff.support);
  v1.use('/admin', staff.admin);
  app.use('/api/v1', v1);

  app.use((req, res) => res.status(404).json({ success: false, error: { code: 'NOT_FOUND', message: `Route ${req.method} ${req.path} not found` }, requestId: req.id }));
  app.use(errorHandler);
  return app;
}

module.exports = createApp;
