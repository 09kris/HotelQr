const { ZodError } = require('zod');

function notFoundHandler(req, res) {
  res.status(404).json({ error: `Route not found: ${req.method} ${req.originalUrl}` });
}

function errorHandler(err, req, res, _next) {
  if (err instanceof ZodError) {
    return res.status(400).json({
      error: 'Validation failed',
      details: err.errors.map((e) => ({
        path: e.path.join('.'),
        message: e.message,
      })),
    });
  }

  // PostgreSQL unique_violation
  if (err.code === '23505') {
    return res.status(409).json({
      error: err.detail || 'A record with this unique value already exists',
    });
  }

  // PostgreSQL invalid_text_representation (e.g. malformed UUID)
  if (err.code === '22P02') {
    return res.status(400).json({ error: 'Invalid identifier format' });
  }

  // PostgreSQL foreign_key_violation
  if (err.code === '23503') {
    return res.status(400).json({ error: 'Referenced record does not exist' });
  }

  if (err.name === 'MulterError') {
    return res.status(400).json({ error: `Upload error: ${err.message}` });
  }

  const statusCode = err.statusCode || 500;
  const message =
    statusCode >= 500 && process.env.NODE_ENV === 'production'
      ? 'Internal server error'
      : err.message || 'Internal server error';

  if (statusCode >= 500) {
    console.error('[ServerError]', err);
  }

  return res.status(statusCode).json({ error: message });
}

module.exports = { notFoundHandler, errorHandler };
