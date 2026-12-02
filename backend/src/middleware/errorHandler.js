const { AppError } = require('../lib/errors');
const logger = require('../lib/logger');

// Maps PG constraint errors to safe API errors; never leaks stack traces.
function mapPgError(err) {
  if (err.code === '23505') return new AppError(409, 'DUPLICATE', 'A record with these details already exists');
  if (err.code === '23514' && err.constraint === 'inventory_no_overbooking') return new AppError(409, 'ROOM_UNAVAILABLE', 'The selected room is no longer available for these dates');
  if (err.code === '23514') return new AppError(422, 'CONSTRAINT_VIOLATION', 'The request violates a data rule');
  if (err.code === '23503') return new AppError(422, 'INVALID_REFERENCE', 'A referenced record does not exist');
  if (err.code === '22P02') return new AppError(400, 'BAD_REQUEST', 'Malformed identifier or value');
  return null;
}

// eslint-disable-next-line no-unused-vars
module.exports = (err, req, res, _next) => {
  let e = err instanceof AppError ? err : mapPgError(err);
  if (!e && err.type === 'entity.parse.failed') e = new AppError(400, 'BAD_JSON', 'Malformed JSON body');
  if (!e) {
    logger.error({ err, requestId: req.id, path: req.path }, 'Unhandled error');
    e = new AppError(500, 'INTERNAL_ERROR', 'Something went wrong. Please try again.');
  } else if (e.status >= 500) {
    logger.error({ code: e.code, requestId: req.id }, e.message);
  }
  res.status(e.status).json({
    success: false,
    error: { code: e.code, message: e.message, ...(e.details ? { details: e.details } : {}) },
    requestId: req.id,
  });
};
