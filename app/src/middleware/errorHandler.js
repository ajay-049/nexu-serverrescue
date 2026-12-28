const logger = require('../config/logger');
const { env } = require('../config/env');

class AppError extends Error {
  constructor(statusCode, message) {
    super(message);
    this.statusCode = statusCode;
  }
}

function notFoundHandler(req, res) {
  res.status(404).json({
    error: `Route not found: ${req.method} ${req.originalUrl}`,
  });
}

function errorHandler(err, req, res, _next) {
  let statusCode = err.statusCode || err.status || 500;
  let message = err.message || 'Internal server error';
  let details;

  if (err.type === 'entity.parse.failed') {
    statusCode = 400;
    message = 'Invalid JSON payload';
  } else if (err.name === 'ValidationError' && err.errors) {
    statusCode = 400;
    message = 'Database validation failed';
    details = Object.values(err.errors).map((e) => ({
      field: e.path,
      message: e.message,
    }));
  } else if (err.name === 'CastError') {
    statusCode = 400;
    message = `Invalid ${err.path} format`;
  } else if (err.code === 11000) {
    statusCode = 409;
    const field = Object.keys(err.keyPattern || {})[0] || 'resource';
    message = `Duplicate value for ${field}`;
  } else if (err.name === 'JsonWebTokenError') {
    statusCode = 401;
    message = 'Invalid token';
  } else if (err.name === 'TokenExpiredError') {
    statusCode = 401;
    message = 'Token expired';
  }

  const meta = {
    method: req.method,
    path: req.originalUrl,
    status: statusCode,
    error: err.message,
  };

  if (statusCode >= 500) {
    logger.error('Unhandled application error', { ...meta, stack: err.stack });
    if (env.nodeEnv === 'production') {
      message = 'Internal server error';
    }
  } else {
    logger.warn('Request error', meta);
  }

  const body = { error: message };
  if (details) body.details = details;
  res.status(statusCode).json(body);
}

module.exports = { AppError, notFoundHandler, errorHandler };
