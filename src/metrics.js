const crypto = require('crypto');
const client = require('@prometheus-io/client');
const logger = require('./logger');

function digest(value) {
  return crypto.createHash('sha256').update(value).digest();
}

// the route pattern, never the raw path, so ids stay out of the labels and the
// number of series does not grow with every order
function routeOf(req, res) {
  if (req.route) return `${res.locals.routeBase ?? req.baseUrl}${req.route.path}`;
  if (req.method === 'GET' && res.statusCode < 400) return 'static';
  return 'unmatched';
}

function createMetrics({ pool }) {
  const registry = new client.Registry();
  client.collectDefaultMetrics({ register: registry, prefix: 'cod_to_card_' });

  const requests = new client.Counter({
    name: 'http_requests_total',
    help: 'HTTP requests by method, route pattern and status',
    labelNames: ['method', 'route', 'status'],
    registers: [registry],
  });

  const duration = new client.Histogram({
    name: 'http_request_duration_seconds',
    help: 'HTTP request duration by method and route pattern',
    labelNames: ['method', 'route'],
    buckets: [0.005, 0.01, 0.025, 0.05, 0.1, 0.25, 0.5, 1, 2.5, 5],
    registers: [registry],
  });

  const databaseUp = new client.Gauge({
    name: 'cod_to_card_database_up',
    help: '1 when the database answers, 0 when it does not',
    registers: [registry],
  });

  const orders = new client.Gauge({
    name: 'cod_to_card_orders',
    help: 'Orders by payment method and status',
    labelNames: ['payment_method', 'status'],
    registers: [registry],
  });

  const payments = new client.Gauge({
    name: 'cod_to_card_payments',
    help: 'Payments by method and status',
    labelNames: ['method', 'status'],
    registers: [registry],
  });

  const outstanding = new client.Gauge({
    name: 'cod_to_card_cod_outstanding_cents',
    help: 'Cash on delivery money not in the shop yet, in euro cents',
    labelNames: ['stage'],
    registers: [registry],
  });

  const mismatches = new client.Gauge({
    name: 'cod_to_card_cod_cash_mismatches',
    help: 'Cash collections that differ from the order total',
    registers: [registry],
  });

  // business numbers are read from the database on every scrape, so they are
  // always current and nothing has to be kept in step by hand
  async function refresh() {
    try {
      const [byOrder, byPayment, cash] = await Promise.all([
        pool.query('select payment_method, status, count(*)::int as n from orders group by 1, 2'),
        pool.query('select method, status, count(*)::int as n from payments group by 1, 2'),
        pool.query(`
          select coalesce(sum(o.amount_minor) filter (where o.status in ('shipped', 'delivered')), 0)::bigint as in_transit,
                 coalesce(sum(c.amount_collected_minor) filter (where o.status = 'cash_collected'), 0)::bigint as with_couriers,
                 count(*) filter (where c.amount_collected_minor is not null
                                    and c.amount_collected_minor <> o.amount_minor)::int as mismatches
            from orders o
            left join cod_collections c on c.order_id = o.id
           where o.payment_method = 'cod'`),
      ]);

      orders.reset();
      for (const r of byOrder.rows) orders.set({ payment_method: r.payment_method, status: r.status }, r.n);
      payments.reset();
      for (const r of byPayment.rows) payments.set({ method: r.method, status: r.status }, r.n);
      outstanding.set({ stage: 'in_transit' }, Number(cash.rows[0].in_transit));
      outstanding.set({ stage: 'with_couriers' }, Number(cash.rows[0].with_couriers));
      mismatches.set(cash.rows[0].mismatches);
      databaseUp.set(1);
    } catch (err) {
      databaseUp.set(0);
      logger.warn('could not read business metrics', { error: err.message });
    }
  }

  function middleware(req, res, next) {
    const stop = duration.startTimer();
    res.on('finish', () => {
      const labels = { method: req.method, route: routeOf(req, res) };
      stop(labels);
      requests.inc({ ...labels, status: String(res.statusCode) });
    });
    next();
  }

  // the metrics hold business figures, so they need their own token. without one
  // configured the endpoint does not exist
  function handler(token) {
    const expected = token ? digest(token) : null;
    return async (req, res) => {
      if (!expected) return res.status(404).json({ error: 'not_found' });
      const match = /^Bearer (.+)$/.exec(req.get('authorization') || '');
      if (!match || !crypto.timingSafeEqual(digest(match[1]), expected)) {
        return res.status(401).set('www-authenticate', 'Bearer').json({ error: 'unauthorized' });
      }
      await refresh();
      res.set('content-type', registry.contentType);
      res.send(await registry.metrics());
    };
  }

  return { middleware, handler };
}

module.exports = { createMetrics };
