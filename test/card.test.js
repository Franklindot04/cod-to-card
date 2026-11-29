const { test, before, after } = require('node:test');
const assert = require('node:assert');
const Stripe = require('stripe');
const { createApp } = require('../src/app');
const { startTestApp, listen, ADMIN_KEY } = require('./helpers');

const WEBHOOK_SECRET = 'whsec_test_only_for_the_tests';
const ADMIN = { authorization: `Bearer ${ADMIN_KEY}`, 'content-type': 'application/json' };

// the real stripe library, used only to sign and check webhook payloads.
// creating it makes no network calls
const real = new Stripe('sk_test_not_a_real_key');

// stands in for the stripe api and records every call
function fakeStripe() {
  const calls = { sessions: [], expired: [], refunds: [] };
  return {
    calls,
    webhooks: real.webhooks,
    checkout: {
      sessions: {
        create: async (params, options) => {
          calls.sessions.push({ params, options });
          const n = calls.sessions.length;
          return { id: `cs_test_${n}`, url: `https://checkout.example/cs_test_${n}` };
        },
        expire: async (id) => {
          calls.expired.push(id);
          return { id, status: 'expired' };
        },
      },
    },
    refunds: {
      create: async (params, options) => {
        calls.refunds.push({ params, options });
        return { id: 're_test_1' };
      },
    },
  };
}

const stripe = fakeStripe();
let ctx;

before(async () => {
  ctx = await startTestApp({ stripe, stripeWebhookSecret: WEBHOOK_SECRET });
});

after(async () => {
  await ctx.stop();
});

const ORDER = {
  customer_name: 'Test Customer',
  customer_phone: '+40 700 000 000',
  delivery_address: 'Test Street 1, Test City',
  items: [
    { name: 'Notebook', quantity: 2, unit_price_minor: 1500 },
    { name: 'Pen', quantity: 1, unit_price_minor: 300 },
  ],
  payment_method: 'card',
};

async function placeCardOrder(baseUrl = ctx.baseUrl) {
  const res = await fetch(`${baseUrl}/orders`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(ORDER),
  });
  return { res, body: await res.json() };
}

const lastSession = () => `cs_test_${stripe.calls.sessions.length}`;

let eventNumber = 0;
function event(type, object) {
  eventNumber += 1;
  return { id: `evt_test_${eventNumber}`, type, data: { object } };
}

function completed(sessionId, amount = 3300) {
  return event('checkout.session.completed', {
    id: sessionId,
    payment_status: 'paid',
    amount_total: amount,
    currency: 'eur',
    payment_intent: `pi_for_${sessionId}`,
  });
}

async function sendEvent(evt, secret = WEBHOOK_SECRET, baseUrl = ctx.baseUrl) {
  const payload = JSON.stringify(evt);
  const signature = real.webhooks.generateTestHeaderString({ payload, secret });
  const res = await fetch(`${baseUrl}/payments/stripe/webhook`, {
    method: 'POST',
    headers: { 'content-type': 'application/json', 'stripe-signature': signature },
    body: payload,
  });
  return { status: res.status, body: await res.json() };
}

async function getOrder(id) {
  return (await fetch(`${ctx.baseUrl}/orders/${id}`, { headers: ADMIN })).json();
}

function post(path, body = {}) {
  return fetch(`${ctx.baseUrl}${path}`, { method: 'POST', headers: ADMIN, body: JSON.stringify(body) });
}

test('a card order returns a checkout link and starts a stripe session in euro', async () => {
  const { res, body } = await placeCardOrder();
  assert.strictEqual(res.status, 201);
  assert.match(body.checkout_url, /^https:\/\/checkout\.example\//);
  assert.deepStrictEqual(body.payment, { method: 'card', status: 'pending', reference: null, paid_at: null });

  const { params, options } = stripe.calls.sessions.at(-1);
  assert.strictEqual(options.idempotencyKey, `checkout-order-${body.id}`);
  assert.strictEqual(params.metadata.order_id, String(body.id));
  assert.deepStrictEqual(params.allowed_payment_method_types, ['card']);
  assert.deepStrictEqual(
    params.line_items.map((l) => [l.quantity, l.price_data.currency, l.price_data.unit_amount, l.price_data.product_data.name]),
    [
      [2, 'eur', 1500, 'Notebook'],
      [1, 'eur', 300, 'Pen'],
    ],
  );
  // no customer details go to stripe
  assert.ok(!JSON.stringify(params).includes('Test Customer'));
  assert.ok(!JSON.stringify(params).includes('Test Street'));
});

test('card orders are refused when card payments are not set up', async () => {
  const http = await listen(createApp({ pool: ctx.pool, adminKey: ADMIN_KEY }));
  try {
    const res = await fetch(`${http.baseUrl}/orders`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify(ORDER),
    });
    assert.strictEqual(res.status, 503);
  } finally {
    await http.close();
  }
});

test('the webhook stays off when it has no signing secret', async () => {
  const http = await listen(createApp({ pool: ctx.pool, adminKey: ADMIN_KEY, stripe }));
  try {
    const { status } = await sendEvent(completed('cs_test_x'), WEBHOOK_SECRET, http.baseUrl);
    assert.strictEqual(status, 503);
  } finally {
    await http.close();
  }
});

test('a webhook with a wrong signature is rejected', async () => {
  const { body } = await placeCardOrder();
  const { status } = await sendEvent(completed(lastSession()), 'whsec_wrong');
  assert.strictEqual(status, 400);
  assert.strictEqual((await getOrder(body.id)).payment.status, 'pending');
});

test('a completed checkout marks the payment paid, and a repeated event changes nothing', async () => {
  const { body } = await placeCardOrder();
  const evt = completed(lastSession());

  const first = await sendEvent(evt);
  assert.strictEqual(first.status, 200);
  assert.strictEqual(first.body.outcome, 'paid');

  const again = await sendEvent(evt);
  assert.strictEqual(again.body.outcome, 'duplicate');

  assert.strictEqual((await getOrder(body.id)).payment.status, 'paid');
  const { rows } = await ctx.pool.query('select count(*)::int as n from processed_events where event_id = $1', [evt.id]);
  assert.strictEqual(rows[0].n, 1);
});

test('a checkout that paid a different amount is not accepted', async () => {
  const { body } = await placeCardOrder();
  const { body: result } = await sendEvent(completed(lastSession(), 100));
  assert.strictEqual(result.outcome, 'amount_mismatch');
  assert.strictEqual((await getOrder(body.id)).payment.status, 'pending');
});

test('an expired checkout fails the payment', async () => {
  const { body } = await placeCardOrder();
  const { body: result } = await sendEvent(event('checkout.session.expired', { id: lastSession() }));
  assert.strictEqual(result.outcome, 'failed');
  assert.strictEqual((await getOrder(body.id)).payment.status, 'failed');
});

test('a paid card order is refunded through stripe, and the refund event is recognised', async () => {
  const { body } = await placeCardOrder();
  const sessionId = lastSession();
  await sendEvent(completed(sessionId));

  const res = await post(`/payments/${body.id}/refund`);
  assert.strictEqual(res.status, 200);
  assert.strictEqual((await res.json()).payment.status, 'refunded');

  const { params, options } = stripe.calls.refunds.at(-1);
  assert.strictEqual(params.payment_intent, `pi_for_${sessionId}`);
  assert.strictEqual(options.idempotencyKey, `refund-order-${body.id}`);

  const { body: result } = await sendEvent(event('charge.refunded', { payment_intent: `pi_for_${sessionId}`, refunded: true }));
  assert.strictEqual(result.outcome, 'already_refunded');
});

test('failing a pending card payment expires its checkout', async () => {
  const { body } = await placeCardOrder();
  const sessionId = lastSession();
  const res = await post(`/payments/${body.id}/fail`);
  assert.strictEqual(res.status, 200);
  assert.strictEqual((await res.json()).payment.status, 'failed');
  assert.ok(stripe.calls.expired.includes(sessionId));
});

test('a paid card order ships and is delivered, with no cash steps', async () => {
  const { body } = await placeCardOrder();
  const ship = { status: 'shipped', courier_name: 'Courier One' };

  const early = await post(`/orders/${body.id}/status`, ship);
  assert.strictEqual(early.status, 409);
  assert.strictEqual((await early.json()).error, 'payment_not_received');

  await sendEvent(completed(lastSession()));

  const shipped = await post(`/orders/${body.id}/status`, ship);
  assert.strictEqual(shipped.status, 200);
  const shippedBody = await shipped.json();
  assert.strictEqual(shippedBody.shipment.courier_name, 'Courier One');
  assert.strictEqual(shippedBody.collection, null);

  assert.strictEqual((await post(`/orders/${body.id}/status`, { status: 'delivered' })).status, 200);
  const cash = await post(`/orders/${body.id}/status`, { status: 'cash_collected', amount_collected_minor: 3300 });
  assert.strictEqual(cash.status, 409);
});
