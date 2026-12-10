class HttpError extends Error {
  constructor(status, message, details) {
    super(message);
    this.status = status;
    this.details = details;
  }
}

function notFound(req, _res, next) {
  next(new HttpError(404, `Route not found: ${req.method} ${req.originalUrl}`));
}

// eslint-disable-next-line no-unused-vars
function errorHandler(err, _req, res, _next) {
  // Malformed JSON body
  if (err.type === 'entity.parse.failed') {
    return res.status(400).json({ message: 'Request body is not valid JSON' });
  }
  if (err.type === 'entity.too.large') {
    return res.status(413).json({ message: 'Request body is too large' });
  }
  if (['ECONNREFUSED', 'ENOTFOUND', 'ETIMEDOUT', 'ER_BAD_DB_ERROR', 'ER_ACCESS_DENIED_ERROR', 'ER_NO_SUCH_TABLE', 'HANDSHAKE_SSL_ERROR'].includes(err.code)) {
    console.error('[db]', err.code, err.message);
    return res.status(503).json({
      // a hosted server cannot "start XAMPP": say what to check there (details stay in the server log)
      message:
        process.env.NODE_ENV === 'production' || process.env.DATABASE_URL
          ? 'The server cannot reach its database right now. Please try again later.'
          : 'Database is unavailable. Start MySQL in XAMPP and import database/inner_map_db.sql.',
    });
  }
  if (err.code === 'ER_DUP_ENTRY') {
    return res.status(409).json({ message: 'That record already exists' });
  }
  const status = err.status || 500;
  if (status >= 500) console.error(err);
  // Unexpected 5xx errors stay generic; an HttpError thrown on purpose (e.g. 503 "not available yet")
  // keeps its message, which was written for the user.
  const body = { message: status >= 500 && !(err instanceof HttpError) ? 'Internal server error' : err.message };
  if (err.details) body.errors = err.details;
  return res.status(status).json(body);
}

// Wraps async route handlers so rejected promises reach errorHandler.
const asyncHandler = (fn) => (req, res, next) => Promise.resolve(fn(req, res, next)).catch(next);

module.exports = { HttpError, notFound, errorHandler, asyncHandler };
