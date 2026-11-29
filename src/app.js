const path = require('path');
const express = require('express');
const logger = require('./logger');
const { requestLogger } = require('./middleware/request-logger');
const { requireAdmin } = require('./middleware/require-admin');
const { rateLimit } = require('./middleware/rate-limit');
const { ordersRouter } = require('./orders');
const { paymentsRouter } = require('./payments/routes');
const { stripeWebhook } = require('./payments/stripe-webhook');
const { createMetrics } = require('./metrics');

function createApp({
  pool,
  adminKey,
  orderRateLimit = 10,
  trustProxyHops = 0,
  stripe = null,
  stripeWebhookSecret = null,
  publicUrl = 'http://localhost:3000',
  metricsToken = null,
}) {
  const app = express();
  app.disable('x-powered-by');

  // behind the azure ingress the client address arrives in x-forwarded-for.
  // trust exactly as many proxies as really sit in front of the app
  app.set('trust proxy', trustProxyHops);

  app.use(requestLogger);

  const metrics = createMetrics({ pool });
  app.use(metrics.middleware);
  app.use(express.static(path.join(__dirname, '..', 'public')));

  // stripe signs the exact bytes it sends, so this route reads the raw body
  // and is registered before the json parser
  app.post(
    '/payments/stripe/webhook',
    express.raw({ type: 'application/json', limit: '256kb' }),
    stripeWebhook({ pool, stripe, webhookSecret: stripeWebhookSecret }),
  );

  app.use(express.json({ limit: '16kb' }));

  // liveness: the process is up and can answer. never touches the database,
  // so a database problem does not get the container restarted
  app.get('/health', (req, res) => {
    res.status(200).json({ status: 'ok', version: process.env.APP_VERSION || 'dev' });
  });

  // readiness: the service can take traffic, which means the database answers
  app.get('/ready', async (req, res) => {
    try {
      await pool.query('select 1');
      res.status(200).json({ status: 'ready' });
    } catch (err) {
      logger.warn('readiness check failed', { request_id: req.id, reason: err.message });
      res.status(503).json({ status: 'not_ready', reason: 'database' });
    }
  });

  app.get('/metrics', metrics.handler(metricsToken));

  // remembers where each router is mounted, so metrics can name the full route
  // even after an error has left the router
  const markBase = (req, res, next) => {
    res.locals.routeBase = req.baseUrl;
    next();
  };

  const admin = requireAdmin(adminKey);

  app.use(
    '/orders',
    markBase,
    ordersRouter(pool, {
      requireAdmin: admin,
      limitOrders: rateLimit({ windowMs: 60_000, max: orderRateLimit }),
      stripe,
      publicUrl,
    }),
  );

  app.use('/payments', markBase, paymentsRouter(pool, { requireAdmin: admin, stripe }));

  app.use((req, res) => {
    res.status(404).json({ error: 'not_found' });
  });

  // request bodies and headers are never logged here, they hold personal data and keys
  // eslint-disable-next-line no-unused-vars
  app.use((err, req, res, next) => {
    if (err.type === 'entity.parse.failed') return res.status(400).json({ error: 'invalid_json' });
    if (err.type === 'entity.too.large') return res.status(413).json({ error: 'body_too_large' });
    logger.error('request failed', { request_id: req.id, error: err.message });
    res.status(500).json({ error: 'internal_error' });
  });

  return app;
}

module.exports = { createApp };
