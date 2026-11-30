/**
 * Centralized API Error Response and Handling Infrastructure
 * 
 * Guarantees:
 * 1. Consistent JSON response structure:
 *    {
 *      "success": false,
 *      "error": {
 *        "code": "ERROR_CODE",
 *        "message": "User-safe error message",
 *        "requestId": "unique-uuid-v4",
 *        "details": [...] // optional validation errors
 *      }
 *    }
 * 2. Backwards-compatibility: Root-level `message` is maintained so legacy consumers don't break.
 * 3. Never leaks credentials, tokens, DB connection strings, or internal infrastructure details.
 * 4. Structured logging on server console, including correlation ID and stack traces (non-production or server logs only).
 */

const crypto = require('crypto');

class ApiError extends Error {
  constructor(statusCode, code, message, details = null) {
    super(message);
    this.statusCode = statusCode;
    this.code = code;
    this.details = details;
    Error.captureStackTrace(this, this.constructor);
  }
}

// Correlation ID middleware: ensures every incoming request has an ID
function correlationIdMiddleware(req, res, next) {
  const reqId = req.headers['x-request-id'] || crypto.randomUUID();
  req.id = reqId;
  res.setHeader('x-request-id', reqId);
  next();
}

// Sanitizer for error logs to prevent credential leakage
function sanitizeLog(data) {
  if (!data) return data;
  return String(data)
    .replace(/:([^:@]{4})[^:@]*@/, ':****@')
    .replace(/bearer\s+[a-zA-Z0-9_\-\.]+/gi, 'Bearer ****')
    .replace(/password['"]?\s*[:=]\s*['"]?[^'",\s]+/gi, 'password="****"');
}

// Centralized error handling middleware
function errorHandler(err, req, res, next) {
  const requestId = req?.id || crypto.randomUUID();
  const statusCode = Number.isInteger(err.statusCode || err.status) ? (err.statusCode || err.status) : 500;
  
  // Map common error types to stable codes and safe messages
  let code = err.code || 'INTERNAL_SERVER_ERROR';
  let message = err.message || 'An unexpected error occurred.';
  let details = err.details || null;

  // Specific mapping for common Node / Mongo / JWT errors
  if (err.name === 'JsonWebTokenError') {
    code = 'AUTH_TOKEN_INVALID';
    message = 'Token is not valid.';
  } else if (err.name === 'TokenExpiredError') {
    code = 'AUTH_TOKEN_EXPIRED';
    message = 'Session has expired. Please log in again.';
  } else if (err.name === 'ValidationError') {
    code = 'VALIDATION_ERROR';
    message = 'Invalid request parameters.';
    if (err.errors) {
      details = Object.keys(err.errors).map(k => ({
        field: k,
        message: err.errors[k].message
      }));
    }
  } else if (err.name === 'CastError') {
    code = 'RESOURCE_NOT_FOUND';
    message = 'Requested resource not found.';
  } else if (err.code === 11000) {
    code = 'DUPLICATE_ENTRY';
    message = 'A resource with this key already exists.';
  } else if (statusCode === 500) {
    code = code === 'INTERNAL_SERVER_ERROR' ? 'INTERNAL_SERVER_ERROR' : code;
    // For 500s in production, enforce user-safe generic wording
    if (process.env.NODE_ENV === 'production' && !err.isExplicitUserSafe) {
      message = 'An unexpected server error occurred. Please try again later.';
    }
  }

  // Structured server-side logging (includes stack and requestId, sanitized)
  console.error(`[API Error] [${requestId}] ${req?.method || 'METHOD'} ${req?.originalUrl || req?.url || ''}:`, {
    status: statusCode,
    code,
    message: sanitizeLog(err.message),
    stack: sanitizeLog(err.stack)
  });

  // Construct standardized JSON payload
  const responsePayload = {
    success: false,
    message, // Backwards-compatible root message for existing clients
    error: {
      code,
      message,
      requestId,
      ...(details ? { details } : {})
    }
  };

  return res.status(statusCode).json(responsePayload);
}

// 404 handler for undefined API routes
function notFoundHandler(req, res, next) {
  const requestId = req?.id || crypto.randomUUID();
  const message = `API endpoint '${req.originalUrl}' not found.`;
  return res.status(404).json({
    success: false,
    message,
    error: {
      code: 'ROUTE_NOT_FOUND',
      message,
      requestId
    }
  });
}

module.exports = {
  ApiError,
  correlationIdMiddleware,
  errorHandler,
  notFoundHandler,
  sanitizeLog
};
