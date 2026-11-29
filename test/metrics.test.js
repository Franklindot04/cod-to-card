const { test, before, after } = require('node:test');
const assert = require('node:assert');
const { createApp } = require('../src/app');
const { createPool } = require('../src/db');
const { startTestApp, listen, ADMIN_KEY, METRICS_TOKEN } = require('./helpers');

let ctx;

before(async () => {
  ctx = await startTestApp();
});

after(async () => {
  await ctx.stop();
});

async function scrape(baseUrl = ctx.baseUrl, token = METRICS_TOKEN) {
  const res = await fetch(`${baseUrl}/metrics`, { headers: { authorization: `Bearer ${token}` } });
  return { res, text: await res.text() };
}

function sample(text, name, labels) {
  const line = text
    .split('\n')
    .find((l) => l.startsWith(`${name}{`) && Object.entries(labels).every(([k, v]) => l.includes(`${k}="${v}"`)));
  return line === undefined ? undefined : Number(line.split(' ').at(-1));
}

test('metrics are off when no token is configured', async () => {
  const http = await listen(createApp({ pool: ctx.pool, adminKey: ADMIN_KEY }));
  try {
    assert.strictEqual((await fetch(`${http.baseUrl}/metrics`)).status, 404);
  } finally {
    await http.close();
  }
});

test('metrics need the right token', async () => {
  assert.strictEqual((await fetch(`${ctx.baseUrl}/metrics`)).status, 401);
  assert.strictEqual((await scrape(ctx.baseUrl, 'wrong')).res.status, 401);
  const { res, text } = await scrape();
  assert.strictEqual(res.status, 200);
  assert.match(res.headers.get('content-type'), /^text\/plain/);
  assert.match(text, /^cod_to_card_database_up 1$/m);
});

test('requests are counted by route pattern, never by raw path', async () => {
  const placed = await (
    await fetch(`${ctx.baseUrl}/orders`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({
        customer_name: 'Test Customer',
        customer_phone: '+40 700 000 000',
        delivery_address: 'Test Street 1, Test City',
        items: [{ name: 'Item', quantity: 1, unit_price_minor: 1000 }],
      }),
    })
  ).json();
  await fetch(`${ctx.baseUrl}/orders/${placed.id}`, { headers: { authorization: `Bearer ${ADMIN_KEY}` } });
  await fetch(`${ctx.baseUrl}/orders/987654`, { headers: { authorization: `Bearer ${ADMIN_KEY}` } });
  await fetch(`${ctx.baseUrl}/nope`);

  const { text } = await scrape();
  assert.ok(sample(text, 'http_requests_total', { method: 'POST', route: '/orders/', status: '201' }) >= 1);
  assert.ok(sample(text, 'http_requests_total', { method: 'GET', route: '/orders/:id', status: '200' }) >= 1);
  assert.ok(sample(text, 'http_requests_total', { method: 'GET', route: '/orders/:id', status: '404' }) >= 1);
  assert.ok(sample(text, 'http_requests_total', { method: 'GET', route: 'unmatched', status: '404' }) >= 1);
  assert.ok(!text.includes('987654'));
  assert.ok(!text.includes(`/orders/${placed.id}"`));
});

test('request durations are recorded as a histogram', async () => {
  const { text } = await scrape();
  assert.match(text, /^http_request_duration_seconds_bucket\{[^}]*route="\/orders\/:id"[^}]*\} \d+/m);
});

test('business numbers come from the database', async () => {
  await ctx.pool.query('truncate orders restart identity cascade');
  for (let i = 0; i < 2; i++) {
    await fetch(`${ctx.baseUrl}/orders`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({
        customer_name: 'Test Customer',
        customer_phone: '+40 700 000 000',
        delivery_address: 'Test Street 1, Test City',
        items: [{ name: 'Item', quantity: 1, unit_price_minor: 1500 }],
      }),
    });
  }
  const admin = { authorization: `Bearer ${ADMIN_KEY}`, 'content-type': 'application/json' };
  await fetch(`${ctx.baseUrl}/orders/1/status`, {
    method: 'POST',
    headers: admin,
    body: JSON.stringify({ status: 'shipped', courier_name: 'Courier One' }),
  });

  const { text } = await scrape();
  assert.strictEqual(sample(text, 'cod_to_card_orders', { payment_method: 'cod', status: 'placed' }), 1);
  assert.strictEqual(sample(text, 'cod_to_card_orders', { payment_method: 'cod', status: 'shipped' }), 1);
  assert.strictEqual(sample(text, 'cod_to_card_payments', { method: 'cod', status: 'pending' }), 2);
  assert.strictEqual(sample(text, 'cod_to_card_cod_outstanding_cents', { stage: 'in_transit' }), 1500);
  assert.strictEqual(sample(text, 'cod_to_card_cod_outstanding_cents', { stage: 'with_couriers' }), 0);
});

test('the database gauge drops to 0 when the database cannot be reached', async () => {
  const pool = createPool('postgres://nobody:nothing@127.0.0.1:1/none');
  const http = await listen(createApp({ pool, adminKey: ADMIN_KEY, metricsToken: METRICS_TOKEN }));
  try {
    const { res, text } = await scrape(http.baseUrl);
    assert.strictEqual(res.status, 200);
    assert.match(text, /^cod_to_card_database_up 0$/m);
  } finally {
    await http.close();
    await pool.end();
  }
});

test('a request that fails inside a router keeps its full route', async () => {
  const pool = createPool('postgres://nobody:nothing@127.0.0.1:1/none');
  const http = await listen(createApp({ pool, adminKey: ADMIN_KEY, metricsToken: METRICS_TOKEN }));
  try {
    const res = await fetch(`${http.baseUrl}/orders`, { headers: { authorization: `Bearer ${ADMIN_KEY}` } });
    assert.strictEqual(res.status, 500);
    const { text } = await scrape(http.baseUrl);
    assert.ok(sample(text, 'http_requests_total', { method: 'GET', route: '/orders/', status: '500' }) >= 1);
    assert.strictEqual(sample(text, 'http_requests_total', { method: 'GET', route: '/', status: '500' }), undefined);
  } finally {
    await http.close();
    await pool.end();
  }
});
