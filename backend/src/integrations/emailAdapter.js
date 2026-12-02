// MOCK e-mail adapter. No SMTP credentials are required: messages are written to the
// structured log and (optionally) appended to a local file. Swap `send` for a real
// provider (SES/SendGrid/SMTP) in production.
const fs = require('fs');
const logger = require('../lib/logger');

const file = process.env.MOCK_EMAIL_FILE; // e.g. ./tmp/emails.log
async function send({ to, subject, body }) {
  if (process.env.MOCK_EMAIL_FAIL === 'true') throw new Error('Mock mail server unavailable');
  logger.info({ to, subject }, 'MOCK EMAIL sent');
  if (file) fs.appendFileSync(file, `--- ${new Date().toISOString()}\nTo: ${to}\nSubject: ${subject}\n\n${body}\n\n`);
  return { messageId: `mock-${Date.now()}` };
}
module.exports = { send, provider: 'mock-email' };
