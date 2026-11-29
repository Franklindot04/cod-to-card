const { test, before, after } = require('node:test');
const assert = require('node:assert');
const { startTestApp, ADMIN_KEY } = require('./helpers');

const ADMIN = { authorization: `Bearer ${ADMIN_KEY}`, 'content-type': 'application/json' };
const REFERENCE = /^CTC-[A-HJ-NP-Z2-9]{8}$/;

let ctx;

before(async () => {
  ctx = await startTestApp();
});

after(async () => {
  await ctx.stop();
});

async function placeOrder(payment_method, price = 2500) {
  const res = await fetch(`${ctx.baseUrl}/orders`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({
      customer_name: 'Test Customer',
      customer_phone: '+40 700 000 000',
      delivery_address: 'Test Street 1, Test City',
      items: [{ name: 'Item', quantity: 1, unit_price_minor: price }],
      ...(payment_method ? { payment_method } : {}),
    }),
  });
  assert.strictEqual(res.status, 201);
  return res.json();
}

function post(path, body = {}, headers = ADMIN) {
  return fetch(`${ctx.baseUrl}${path}`, { method: 'POST', headers, body: JSON.stringify(body) });
}

test('a cash on delivery order starts with a pending payment and no reference', async () => {
  const order = await placeOrder();
  assert.strictEqual(order.currency, 'EUR');
  assert.deepStrictEqual(order.payment, { method: 'cod', status: 'pending', reference: null, paid_at: null });
});

test('a bank transfer order gets a unique reference', async () => {
  const a = await placeOrder('bank_transfer');
  const b = await placeOrder('bank_transfer');
  assert.strictEqual(a.payment.status, 'pending');
  assert.match(a.payment.reference, REFERENCE);
  assert.notStrictEqual(a.payment.reference, b.payment.reference);
});

test('an unknown payment method is rejected', async () => {
  const res = await fetch(`${ctx.baseUrl}/orders`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({
      customer_name: 'Test Customer',
      customer_phone: '+40 700 000 000',
      delivery_address: 'Test Street 1, Test City',
      items: [{ name: 'Item', quantity: 1, unit_price_minor: 100 }],
      payment_method: 'cheque',
    }),
  });
  assert.strictEqual(res.status, 400);
});

test('a bank transfer is confirmed by its reference and exact amount', async () => {
  const order = await placeOrder('bank_transfer', 4200);

  const wrong = await post('/payments/bank-transfer/confirm', { reference: order.payment.reference, amount_minor: 4000 });
  assert.strictEqual(wrong.status, 409);
  assert.deepStrictEqual(await wrong.json(), { error: 'amount_mismatch', expected_minor: 4200, received_minor: 4000 });

  const res = await post('/payments/bank-transfer/confirm', { reference: order.payment.reference, amount_minor: 4200 });
  assert.strictEqual(res.status, 200);
  const paid = await res.json();
  assert.strictEqual(paid.payment.status, 'paid');
  assert.ok(paid.payment.paid_at);

  const again = await post('/payments/bank-transfer/confirm', { reference: order.payment.reference, amount_minor: 4200 });
  assert.strictEqual(again.status, 409);
});

test('an unknown or badly formed reference is refused', async () => {
  assert.strictEqual((await post('/payments/bank-transfer/confirm', { reference: 'CTC-AAAAAAAA', amount_minor: 100 })).status, 404);
  assert.strictEqual((await post('/payments/bank-transfer/confirm', { reference: 'hello', amount_minor: 100 })).status, 400);
});

test('a paid bank transfer can be refunded, a pending one cannot', async () => {
  const order = await placeOrder('bank_transfer', 1000);
  assert.strictEqual((await post(`/payments/${order.id}/refund`)).status, 409);

  await post('/payments/bank-transfer/confirm', { reference: order.payment.reference, amount_minor: 1000 });
  const res = await post(`/payments/${order.id}/refund`);
  assert.strictEqual(res.status, 200);
  assert.strictEqual((await res.json()).payment.status, 'refunded');
});

test('a pending bank transfer can be failed', async () => {
  const order = await placeOrder('bank_transfer', 1000);
  const res = await post(`/payments/${order.id}/fail`);
  assert.strictEqual(res.status, 200);
  assert.strictEqual((await res.json()).payment.status, 'failed');
});

test('cash on delivery payments only change through the delivery flow', async () => {
  const order = await placeOrder();
  assert.strictEqual((await post(`/payments/${order.id}/fail`)).status, 409);
  assert.strictEqual((await post(`/payments/${order.id}/refund`)).status, 409);
});

test('handing the cash over marks the payment paid', async () => {
  const order = await placeOrder();
  for (const body of [
    { status: 'shipped', courier_name: 'Courier One' },
    { status: 'delivered' },
    { status: 'cash_collected', amount_collected_minor: 2500 },
    { status: 'cash_handed_over', received_by: 'Shop Owner' },
  ]) {
    assert.strictEqual((await post(`/orders/${order.id}/status`, body)).status, 200);
  }
  const done = await (await fetch(`${ctx.baseUrl}/orders/${order.id}`, { headers: ADMIN })).json();
  assert.strictEqual(done.payment.status, 'paid');
});

test('a refused delivery fails the payment', async () => {
  const order = await placeOrder();
  await post(`/orders/${order.id}/status`, { status: 'shipped', courier_name: 'Courier One' });
  const res = await post(`/orders/${order.id}/status`, { status: 'refused' });
  assert.strictEqual((await res.json()).payment.status, 'failed');
});

test('the delivery flow is for cash on delivery orders only', async () => {
  const order = await placeOrder('bank_transfer');
  const res = await post(`/orders/${order.id}/status`, { status: 'shipped', courier_name: 'Courier One' });
  assert.strictEqual(res.status, 409);
});

test('payment routes need the admin key', async () => {
  const order = await placeOrder('bank_transfer');
  const res = await post('/payments/bank-transfer/confirm', { reference: order.payment.reference, amount_minor: 2500 }, {
    'content-type': 'application/json',
  });
  assert.strictEqual(res.status, 401);
});
