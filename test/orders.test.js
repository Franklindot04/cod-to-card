const { test, before, after } = require('node:test');
const assert = require('node:assert');
const { startTestApp, ADMIN_KEY } = require('./helpers');

const ADMIN = { authorization: `Bearer ${ADMIN_KEY}` };

let ctx;

before(async () => {
  ctx = await startTestApp();
});

after(async () => {
  await ctx.stop();
});

function validOrder(overrides = {}) {
  return {
    customer_name: 'Test Customer',
    customer_phone: '+40 700 000 000',
    delivery_address: 'Test Street 1, Test City',
    items: [
      { name: 'Notebook', quantity: 2, unit_price_minor: 2500 },
      { name: 'Pen', quantity: 3, unit_price_minor: 400 },
    ],
    ...overrides,
  };
}

async function post(body) {
  return fetch(`${ctx.baseUrl}/orders`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: typeof body === 'string' ? body : JSON.stringify(body),
  });
}

test('creates an order and works out the total on the server', async () => {
  const res = await post(validOrder({ amount_minor: 1 }));
  assert.strictEqual(res.status, 201);
  const order = await res.json();
  assert.strictEqual(res.headers.get('location'), `/orders/${order.id}`);
  assert.strictEqual(order.amount_minor, 2 * 2500 + 3 * 400);
  assert.strictEqual(order.currency, 'RON');
  assert.strictEqual(order.payment_method, 'cod');
  assert.strictEqual(order.status, 'placed');
});

test('reads an order back by id', async () => {
  const created = await (await post(validOrder())).json();
  const res = await fetch(`${ctx.baseUrl}/orders/${created.id}`, { headers: ADMIN });
  assert.strictEqual(res.status, 200);
  assert.deepStrictEqual(await res.json(), created);
});

test('lists orders newest first and respects the limit', async () => {
  await post(validOrder({ customer_name: 'First' }));
  await post(validOrder({ customer_name: 'Second' }));
  const res = await fetch(`${ctx.baseUrl}/orders?limit=2`, { headers: ADMIN });
  assert.strictEqual(res.status, 200);
  const { orders } = await res.json();
  assert.strictEqual(orders.length, 2);
  assert.strictEqual(orders[0].customer_name, 'Second');
  assert.strictEqual(orders[1].customer_name, 'First');
});

test('rejects a limit out of range', async () => {
  const res = await fetch(`${ctx.baseUrl}/orders?limit=500`, { headers: ADMIN });
  assert.strictEqual(res.status, 400);
});

test('returns 404 for an order that does not exist', async () => {
  assert.strictEqual((await fetch(`${ctx.baseUrl}/orders/999999`, { headers: ADMIN })).status, 404);
  assert.strictEqual((await fetch(`${ctx.baseUrl}/orders/abc`, { headers: ADMIN })).status, 404);
});

test('rejects an invalid order with every problem listed', async () => {
  const res = await post({ customer_name: '', customer_phone: 'call me', items: [] });
  assert.strictEqual(res.status, 400);
  const body = await res.json();
  assert.strictEqual(body.error, 'validation_failed');
  assert.ok(body.details.length >= 4);
});

test('rejects bad item values', async () => {
  const res = await post(validOrder({ items: [{ name: 'Pen', quantity: 0.5, unit_price_minor: 1.99 }] }));
  assert.strictEqual(res.status, 400);
  const { details } = await res.json();
  assert.ok(details.some((d) => d.includes('quantity')));
  assert.ok(details.some((d) => d.includes('unit_price_minor')));
});

test('rejects an unsupported currency', async () => {
  const res = await post(validOrder({ currency: 'USD' }));
  assert.strictEqual(res.status, 400);
});

test('rejects broken json', async () => {
  const res = await post('{"customer_name": ');
  assert.strictEqual(res.status, 400);
  assert.deepStrictEqual(await res.json(), { error: 'invalid_json' });
});
