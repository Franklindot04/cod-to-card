const crypto = require('crypto');
const logger = require('../logger');

function digest(value) {
  return crypto.createHash('sha256').update(value).digest();
}

// both sides are hashed first so they have the same length, which lets the
// comparison run in constant time and leak nothing through timing
function requireAdmin(expectedKey) {
  const expected = expectedKey ? digest(expectedKey) : null;

  return (req, res, next) => {
    if (!expected) {
      // fail closed: no key configured means nobody gets in
      return res.status(503).json({ error: 'admin_access_not_configured' });
    }

    const match = /^Bearer (.+)$/.exec(req.get('authorization') || '');
    if (!match || !crypto.timingSafeEqual(digest(match[1]), expected)) {
      logger.warn('admin access refused', { request_id: req.id, path: req.originalUrl.split('?')[0] });
      return res.status(401).set('www-authenticate', 'Bearer').json({ error: 'unauthorized' });
    }

    next();
  };
}

module.exports = { requireAdmin };
