class HttpError extends Error {
  /**
   * @param {number} status
   * @param {string} message
   * @param {Record<string, string>} [details]
   */
  constructor(status, message, details) {
    super(message);
    this.name = 'HttpError';
    this.status = status;
    this.details = details;
  }
}

function errorHandler(err, req, res, _next) {
  if (err instanceof HttpError) {
    const payload = { error: err.message };
    if (err.details && Object.keys(err.details).length > 0) {
      payload.details = err.details;
    }
    return res.status(err.status).json(payload);
  }

  if (err && err.code === 11000) {
    const field = Object.keys(err.keyPattern || err.keyValue || {})[0] || 'field';
    return res.status(409).json({
      error: `Duplicate value for ${field}`,
      details: { [field]: `${field} already exists` },
    });
  }

  if (err && err.name === 'ValidationError') {
    const details = {};
    for (const [field, fieldErr] of Object.entries(err.errors || {})) {
      details[field] = fieldErr.message;
    }
    return res.status(400).json({
      error: 'Validation failed',
      details,
    });
  }

  if (err && err.name === 'CastError') {
    return res.status(400).json({
      error: `Invalid value for ${err.path}`,
      details: { [err.path]: `Invalid ${err.path}` },
    });
  }

  if (err && err.type === 'entity.parse.failed') {
    return res.status(400).json({
      error: 'Malformed JSON request body',
    });
  }

  console.error('Unhandled error:', err);
  return res.status(500).json({
    error: 'Internal server error',
  });
}

module.exports = { HttpError, errorHandler };
