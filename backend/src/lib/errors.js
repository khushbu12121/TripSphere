class AppError extends Error {
  constructor(status, code, message, details) {
    super(message);
    this.status = status;
    this.code = code;
    this.details = details;
  }
}

const Errors = {
  badRequest: (msg, details) => new AppError(400, 'BAD_REQUEST', msg, details),
  validation: (details) => new AppError(422, 'VALIDATION_ERROR', 'Request validation failed', details),
  unauthorized: (msg = 'Authentication required') => new AppError(401, 'UNAUTHORIZED', msg),
  forbidden: (msg = 'You do not have permission to perform this action') => new AppError(403, 'FORBIDDEN', msg),
  notFound: (what = 'Resource') => new AppError(404, 'NOT_FOUND', `${what} not found`),
  conflict: (code, msg, details) => new AppError(409, code, msg, details),
  gone: (code, msg) => new AppError(410, code, msg),
  unavailable: (code, msg) => new AppError(503, code, msg),
  paymentRequired: (code, msg, details) => new AppError(402, code, msg, details),
};

module.exports = { AppError, Errors };
