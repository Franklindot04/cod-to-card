const crypto = require('crypto');
const logger = require('../logger');

const SAFE_ID = /^[A-Za-z0-9_-]{1,64}$/;

function requestLogger(req, res, next) {
  const incoming = req.get('x-request-id');
  const requestId = incoming && SAFE_ID.test(incoming) ? incoming : crypto.randomUUID();
  const started = process.hrtime.bigint();

  req.id = requestId;
  res.set('x-request-id', requestId);

  res.on('finish', () => {
    const durationMs = Number(process.hrtime.bigint() - started) / 1e6;
    const level = res.statusCode >= 500 ? 'error' : res.statusCode >= 400 ? 'warn' : 'info';

    logger[level]('request completed', {
      request_id: requestId,
      method: req.method,
      path: req.originalUrl.split('?')[0],
      status: res.statusCode,
      duration_ms: Math.round(durationMs * 10) / 10,
    });
  });

  next();
}

module.exports = { requestLogger };
