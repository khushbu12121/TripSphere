const pino = require('pino');
const config = require('../config');

// Structured JSON logs. Sensitive fields are redacted so card data / tokens never reach logs.
const logger = pino({
  level: config.logLevel,
  redact: {
    paths: ['req.headers.authorization', 'req.headers.cookie', '*.password', '*.cardNumber', '*.card.number', '*.cvc', '*.refreshToken', '*.token'],
    censor: '[REDACTED]',
  },
  base: { service: 'tripsphere-api' },
});

module.exports = logger;
