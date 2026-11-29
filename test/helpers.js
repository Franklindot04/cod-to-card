const { createPool } = require('../src/db');
const { migrate } = require('../src/migrate');
const { createApp } = require('../src/app');

const TEST_DATABASE_URL = process.env.TEST_DATABASE_URL || 'postgres://cod:cod@localhost:5433/cod_test';

async function listen(app) {
  const server = await new Promise((resolve) => {
    const s = app.listen(0, () => resolve(s));
  });
  return {
    baseUrl: `http://127.0.0.1:${server.address().port}`,
    async close() {
      server.closeAllConnections();
      await new Promise((resolve) => server.close(resolve));
    },
  };
}

// a migrated, empty database and a running app on a random port
const ADMIN_KEY = 'test-admin-key';
const METRICS_TOKEN = 'test-metrics-token';

async function startTestApp({ orderRateLimit = 1000, stripe = null, stripeWebhookSecret = null, metricsToken = METRICS_TOKEN } = {}) {
  process.env.LOG_LEVEL = 'error';
  const pool = createPool(TEST_DATABASE_URL);
  await migrate(pool);
  await pool.query('truncate orders, processed_events restart identity cascade');
  const http = await listen(createApp({ pool, adminKey: ADMIN_KEY, orderRateLimit, stripe, stripeWebhookSecret, metricsToken }));
  return {
    pool,
    baseUrl: http.baseUrl,
    async stop() {
      await http.close();
      await pool.end();
    },
  };
}

module.exports = { startTestApp, listen, ADMIN_KEY, METRICS_TOKEN };
