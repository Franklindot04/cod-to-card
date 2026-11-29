const { createApp } = require('./app');
const { createPool } = require('./db');
const { migrate } = require('./migrate');
const { createStripe } = require('./payments/stripe');
const logger = require('./logger');

async function main() {
  if (!process.env.DATABASE_URL) {
    logger.error('DATABASE_URL is not set');
    process.exit(1);
  }

  const pool = createPool(process.env.DATABASE_URL);
  pool.on('error', (err) => logger.error('idle database connection failed', { error: err.message }));

  if (process.env.RUN_MIGRATIONS !== 'false') {
    await migrate(pool);
  }

  const port = Number(process.env.PORT) || 3000;
  if (!process.env.ADMIN_API_KEY) {
    logger.warn('ADMIN_API_KEY is not set, admin routes will refuse every request');
  }

  const stripe = createStripe(process.env.STRIPE_SECRET_KEY);
  if (!process.env.STRIPE_WEBHOOK_SECRET) {
    logger.warn('STRIPE_WEBHOOK_SECRET is not set, card payment confirmations are switched off');
  }

  const app = createApp({
    pool,
    adminKey: process.env.ADMIN_API_KEY,
    orderRateLimit: Number(process.env.ORDER_RATE_LIMIT) || 10,
    trustProxyHops: Number(process.env.TRUST_PROXY_HOPS) || 0,
    stripe,
    stripeWebhookSecret: process.env.STRIPE_WEBHOOK_SECRET,
    publicUrl: process.env.PUBLIC_URL || `http://localhost:${port}`,
    metricsToken: process.env.METRICS_TOKEN,
  });
  const server = app.listen(port, () => {
    logger.info('server listening', { port });
  });

  function shutdown(signal) {
    logger.info('shutting down', { signal });
    server.close(async () => {
      await pool.end();
      process.exit(0);
    });
  }

  process.on('SIGTERM', () => shutdown('SIGTERM'));
  process.on('SIGINT', () => shutdown('SIGINT'));
}

main().catch((err) => {
  logger.error('startup failed', { error: err.message });
  process.exit(1);
});
