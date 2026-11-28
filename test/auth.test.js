const { test, before, after } = require('node:test');
const assert = require('node:assert');
const { createApp } = require('../src/app');
const { createPool } = require('../src/db');
const { startTestApp, listen, ADMIN_KEY } = require('./helpers');

let ctx;

before(async () => {
  ctx = await startTestApp({ orderRateLimit: 3 });
});

after(async () => {
  await ctx.stop();
});

const order = {
  customer_name: 'Test Customer',
  customer_phone: '+40 700 000 000',
  delivery_address: 'Test Street 1, Test City',
  items: [{ name: 'Notebook', quantity: 1, unit_price_minor: 2500 }],
};

function placeOrder() {
  return fetch(`${ctx.baseUrl}/orders`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(order),
  });
}

test('listing orders without a key is refused', async () => {
  const res = await fetch(`${ctx.baseUrl}/orders`);
  assert.strictEqual(res.status, 401);
  assert.strictEqual(res.headers.get('www-authenticate'), 'Bearer');
});

test('reading an order without a key is refused', async () => {
  const res = await fetch(`${ctx.baseUrl}/orders/1`);
  assert.strictEqual(res.status, 401);
});

test('a wrong key is refused', async () => {
  const res = await fetch(`${ctx.baseUrl}/orders`, { headers: { authorization: 'Bearer not-the-key' } });
  assert.strictEqual(res.status, 401);
});

test('the right key gets in', async () => {
  const res = await fetch(`${ctx.baseUrl}/orders`, { headers: { authorization: `Bearer ${ADMIN_KEY}` } });
  assert.strictEqual(res.status, 200);
});

test('placing an order needs no key', async () => {
  const res = await placeOrder();
  assert.strictEqual(res.status, 201);
});

test('too many orders from one address are slowed down', async () => {
  // the limit here is 3 a minute and the test above already used one
  const statuses = [];
  for (let i = 0; i < 3; i++) statuses.push((await placeOrder()).status);
  assert.deepStrictEqual(statuses, [201, 201, 429]);

  const res = await placeOrder();
  assert.strictEqual(res.status, 429);
  assert.ok(Number(res.headers.get('retry-after')) > 0);
});

test('admin routes refuse everything when no key is configured', async () => {
  const pool = createPool('postgres://nobody:nothing@127.0.0.1:1/none');
  const http = await listen(createApp({ pool }));
  try {
    const res = await fetch(`${http.baseUrl}/orders`, { headers: { authorization: 'Bearer anything' } });
    assert.strictEqual(res.status, 503);
  } finally {
    await http.close();
    await pool.end();
  }
});
