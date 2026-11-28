const express = require('express');
const { codRoutes } = require('./cod');

const CURRENCIES = ['RON', 'EUR'];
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

  const { customer_name, customer_phone, delivery_address, items, currency = 'RON' } = body;
  const errors = [];

  if (!isText(customer_name, 1, 200)) errors.push('customer_name must be 1 to 200 characters');
  if (typeof customer_phone !== 'string' || !/^\+?[0-9 ]{6,20}$/.test(customer_phone.trim())) {
    errors.push('customer_phone must be 6 to 20 digits or spaces, optionally starting with +');
  }
  if (!isText(delivery_address, 5, 500)) errors.push('delivery_address must be 5 to 500 characters');
  if (!CURRENCIES.includes(currency)) errors.push(`currency must be one of ${CURRENCIES.join(', ')}`);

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
        errors.push(`items[${i}].unit_price_minor must be a whole number of minor units from 1 to 10000000`);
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
      items: cleanItems,
      amount_minor: cleanItems.reduce((sum, item) => sum + item.quantity * item.unit_price_minor, 0),
    },
  };
}

// bigint columns arrive as strings from the driver, the values here stay well
// inside the safe integer range
function toApi(row) {
  return {
    id: Number(row.id),
    customer_name: row.customer_name,
    customer_phone: row.customer_phone,
    delivery_address: row.delivery_address,
    items: row.items,
    amount_minor: Number(row.amount_minor),
    currency: row.currency,
    payment_method: row.payment_method,
    status: row.status,
    created_at: row.created_at,
    updated_at: row.updated_at,
  };
}

function ordersRouter(pool, { requireAdmin, limitOrders }) {
  const router = express.Router();

  router.post('/', limitOrders, async (req, res) => {
    const { errors, order } = validateOrder(req.body);
    if (errors) return res.status(400).json({ error: 'validation_failed', details: errors });

    const { rows } = await pool.query(
      `insert into orders (customer_name, customer_phone, delivery_address, items, amount_minor, currency)
       values ($1, $2, $3, $4, $5, $6)
       returning *`,
      [
        order.customer_name,
        order.customer_phone,
        order.delivery_address,
        JSON.stringify(order.items),
        order.amount_minor,
        order.currency,
      ],
    );

    res.status(201).location(`/orders/${rows[0].id}`).json(toApi(rows[0]));
  });

  // everything below is for the shop owner only, including routes added later
  router.use(requireAdmin);

  codRoutes(router, pool, toApi);

  router.get('/', async (req, res) => {
    const limit = req.query.limit === undefined ? 20 : Number(req.query.limit);
    if (!Number.isInteger(limit) || limit < 1 || limit > 100) {
      return res.status(400).json({ error: 'validation_failed', details: ['limit must be a whole number from 1 to 100'] });
    }
    const { rows } = await pool.query('select * from orders order by id desc limit $1', [limit]);
    res.json({ orders: rows.map(toApi) });
  });

  router.get('/:id', async (req, res) => {
    if (!/^[1-9][0-9]{0,17}$/.test(req.params.id)) return res.status(404).json({ error: 'not_found' });
    const { rows } = await pool.query('select * from orders where id = $1', [req.params.id]);
    if (!rows.length) return res.status(404).json({ error: 'not_found' });
    res.json(toApi(rows[0]));
  });

  return router;
}

module.exports = { ordersRouter, validateOrder };
