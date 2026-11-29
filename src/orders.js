const express = require('express');
const logger = require('./logger');
const { codRoutes } = require('./cod');
const payments = require('./payments');
const { startCheckout } = require('./payments/stripe');
const { ORDER_SELECT, toApi, loadOrder } = require('./order-view');

const CURRENCIES = ['EUR'];
const MAX_ITEMS = 50;

function isText(value, min, max) {
  return typeof value === 'string' && value.trim().length >= min && value.trim().length <= max;
}

// returns either { errors } or { order }. the total is always worked out here,
// any amount sent by the caller is ignored
function validateOrder(body) {
  if (!body || typeof body !== 'object' || Array.isArray(body)) {
    return { errors: ['body must be a JSON object'] };
  }

  const {
    customer_name,
    customer_phone,
    delivery_address,
    items,
    currency = 'EUR',
    payment_method = 'cod',
  } = body;
  const errors = [];

  if (!isText(customer_name, 1, 200)) errors.push('customer_name must be 1 to 200 characters');
  if (typeof customer_phone !== 'string' || !/^\+?[0-9 ]{6,20}$/.test(customer_phone.trim())) {
    errors.push('customer_phone must be 6 to 20 digits or spaces, optionally starting with +');
  }
  if (!isText(delivery_address, 5, 500)) errors.push('delivery_address must be 5 to 500 characters');
  if (!CURRENCIES.includes(currency)) errors.push(`currency must be ${CURRENCIES.join(', ')}`);
  if (!payments.METHOD_NAMES.includes(payment_method)) {
    errors.push(`payment_method must be one of ${payments.METHOD_NAMES.join(', ')}`);
  }

  if (!Array.isArray(items) || items.length < 1 || items.length > MAX_ITEMS) {
    errors.push(`items must be a list of 1 to ${MAX_ITEMS} entries`);
  } else {
    items.forEach((item, i) => {
      if (!item || typeof item !== 'object') {
        errors.push(`items[${i}] must be an object`);
        return;
      }
      if (!isText(item.name, 1, 200)) errors.push(`items[${i}].name must be 1 to 200 characters`);
      if (!Number.isInteger(item.quantity) || item.quantity < 1 || item.quantity > 1000) {
        errors.push(`items[${i}].quantity must be a whole number from 1 to 1000`);
      }
      if (!Number.isInteger(item.unit_price_minor) || item.unit_price_minor < 1 || item.unit_price_minor > 10000000) {
        errors.push(`items[${i}].unit_price_minor must be a whole number of cents from 1 to 10000000`);
      }
    });
  }

  if (errors.length) return { errors };

  const cleanItems = items.map((item) => ({
    name: item.name.trim(),
    quantity: item.quantity,
    unit_price_minor: item.unit_price_minor,
  }));

  return {
    order: {
      customer_name: customer_name.trim(),
      customer_phone: customer_phone.trim(),
      delivery_address: delivery_address.trim(),
      currency,
      payment_method,
      items: cleanItems,
      amount_minor: cleanItems.reduce((sum, item) => sum + item.quantity * item.unit_price_minor, 0),
    },
  };
}

function ordersRouter(pool, { requireAdmin, limitOrders, stripe, publicUrl }) {
  const router = express.Router();

  // the order and its payment are created together or not at all
  router.post('/', limitOrders, async (req, res) => {
    const { errors, order } = validateOrder(req.body);
    if (errors) return res.status(400).json({ error: 'validation_failed', details: errors });
    if (order.payment_method === 'card' && !stripe) {
      return res.status(503).json({ error: 'card_payments_unavailable' });
    }

    const client = await pool.connect();
    let id;
    try {
      await client.query('begin');
      const { rows } = await client.query(
        `insert into orders (customer_name, customer_phone, delivery_address, items, amount_minor, currency, payment_method)
         values ($1, $2, $3, $4, $5, $6, $7)
         returning id, payment_method`,
        [
          order.customer_name,
          order.customer_phone,
          order.delivery_address,
          JSON.stringify(order.items),
          order.amount_minor,
          order.currency,
          order.payment_method,
        ],
      );
      id = rows[0].id;
      await payments.start(client, rows[0]);
      await client.query('commit');
    } catch (err) {
      await client.query('rollback').catch(() => {});
      throw err;
    } finally {
      client.release();
    }

    let checkoutUrl;
    if (order.payment_method === 'card') {
      try {
        const session = await startCheckout(stripe, { orderId: id, items: order.items, publicUrl });
        await pool.query('update payments set provider_session_id = $2, updated_at = now() where order_id = $1', [
          id,
          session.id,
        ]);
        checkoutUrl = session.url;
      } catch (err) {
        logger.error('could not start the card checkout', { request_id: req.id, order_id: Number(id), error: err.message });
        await payments.fail(pool, id).catch(() => {});
        return res.status(502).json({ error: 'payment_provider_unavailable', order_id: Number(id) });
      }
    }

    const body = toApi(await loadOrder(pool, id));
    if (checkoutUrl) body.checkout_url = checkoutUrl;
    res.status(201).location(`/orders/${id}`).json(body);
  });

  // everything below is for the shop owner only, including routes added later
  router.use(requireAdmin);

  codRoutes(router, pool);

  router.get('/', async (req, res) => {
    const limit = req.query.limit === undefined ? 20 : Number(req.query.limit);
    if (!Number.isInteger(limit) || limit < 1 || limit > 100) {
      return res.status(400).json({ error: 'validation_failed', details: ['limit must be a whole number from 1 to 100'] });
    }
    const { rows } = await pool.query(`${ORDER_SELECT} order by o.id desc limit $1`, [limit]);
    res.json({ orders: rows.map(toApi) });
  });

  router.get('/:id', async (req, res) => {
    if (!/^[1-9][0-9]{0,17}$/.test(req.params.id)) return res.status(404).json({ error: 'not_found' });
    const order = await loadOrder(pool, req.params.id);
    if (!order) return res.status(404).json({ error: 'not_found' });
    res.json(toApi(order));
  });

  return router;
}

module.exports = { ordersRouter, validateOrder };
