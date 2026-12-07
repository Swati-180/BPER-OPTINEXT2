const jwt = require('jsonwebtoken');
const crypto = require('crypto');

module.exports = (req, res, next) => {
  const token = req.header('Authorization')?.replace('Bearer ', '');
  const requestId = req.id || crypto.randomUUID();

  if (!token) {
    return res.status(401).json({
      success: false,
      message: 'No token, authorization denied',
      error: {
        code: 'AUTH_TOKEN_MISSING',
        message: 'No token, authorization denied',
        requestId
      }
    });
  }

  try {
    const decoded = jwt.verify(token, process.env.JWT_SECRET);
    if (decoded && decoded.mustChangePassword === true) {
      const reqPath = String(req.originalUrl || req.url || req.path || '').split('?')[0];
      const allowedPaths = [
        '/api/auth/me',
        '/api/auth/me/change-password',
        '/api/auth/change-password',
        '/me',
        '/me/change-password',
        '/change-password'
      ];
      if (!allowedPaths.includes(reqPath)) {
        return res.status(403).json({
          success: false,
          code: 'PASSWORD_CHANGE_REQUIRED',
          message: 'You must change your temporary password before accessing the platform.',
          error: {
            code: 'PASSWORD_CHANGE_REQUIRED',
            message: 'You must change your temporary password before accessing the platform.',
            requestId
          }
        });
      }
    }
    req.user = decoded;
    next();
  } catch (err) {
    const code = err.name === 'TokenExpiredError' ? 'AUTH_TOKEN_EXPIRED' : 'AUTH_TOKEN_INVALID';
    const message = err.name === 'TokenExpiredError' ? 'Session has expired. Please log in again.' : 'Token is not valid';
    return res.status(401).json({
      success: false,
      message,
      error: {
        code,
        message,
        requestId
      }
    });
  }
};
