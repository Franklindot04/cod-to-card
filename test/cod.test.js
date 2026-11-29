const { test, before, after } = require('node:test');
const assert = require('node:assert');
const { startTestApp, ADMIN_KEY } = require('./helpers');

const ADMIN = { authorization: `Bearer ${ADMIN_KEY}`, 'content-type': 'application/json' };

let ctx;

before(async () => {
  ctx = await startTestApp();
});

after(async () => {
  await ctx.stop();
});

async function placeOrder(price) {
  const res = await fetch(`${ctx.baseUrl}/orders`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({
      customer_name: 'Test Customer',
      customer_phone: '+40 700 000 000',
      delivery_address: 'Test Street 1, Test City',
      items: [{ name: 'Item', quantity: 1, unit_price_minor: price }],
    }),
  });
  return (await res.json()).id;
}

function move(id, body, headers = ADMIN) {
  return fetch(`${ctx.baseUrl}/orders/${id}/status`, { method: 'POST', headers, body: JSON.stringify(body) });
}

async function moveOk(id, body) {
  const res = await move(id, body);
  const json = await res.json();
  assert.strictEqual(res.status, 200, JSON.stringify(json));
  return json;
}

test('an order goes all the way to the cash being handed over', async () => {
  const id = await placeOrder(2500);
  await moveOk(id, { status: 'shipped', courier_name: 'Courier One' });
  await moveOk(id, { status: 'delivered' });
  await moveOk(id, { status: 'cash_collected', amount_collected_minor: 2500 });
  const done = await moveOk(id, { status: 'cash_handed_over', received_by: 'Shop Owner', note: 'end of day' });

  assert.strictEqual(done.status, 'cash_handed_over');
  assert.strictEqual(done.collection.courier_name, 'Courier One');
  assert.strictEqual(done.collection.received_by, 'Shop Owner');
  assert.strictEqual(done.collection.amount_mismatch, false);

  const history = await (await fetch(`${ctx.baseUrl}/orders/${id}/history`, { headers: ADMIN })).json();
  assert.deepStrictEqual(
    history.events.map((e) => `${e.from}>${e.to}`),
    ['placed>shipped', 'shipped>delivered', 'delivered>cash_collected', 'cash_collected>cash_handed_over'],
  );
  assert.strictEqual(history.events[3].note, 'end of day');
});

test('skipping a step is refused and the allowed moves are listed', async () => {
  const id = await placeOrder(1000);
  const res = await move(id, { status: 'cash_handed_over', received_by: 'Shop Owner' });
  assert.strictEqual(res.status, 409);
  const body = await res.json();
  assert.strictEqual(body.from, 'placed');
  assert.deepStrictEqual(body.allowed, ['shipped']);
});

test('each step asks for what it needs', async () => {
  const id = await placeOrder(1000);
  assert.strictEqual((await move(id, { status: 'shipped' })).status, 400);
  await moveOk(id, { status: 'shipped', courier_name: 'Courier One' });
  await moveOk(id, { status: 'delivered' });
  assert.strictEqual((await move(id, { status: 'cash_collected' })).status, 400);
  assert.strictEqual((await move(id, { status: 'cash_collected', amount_collected_minor: 9.5 })).status, 400);
});

test('unknown statuses and orders are rejected', async () => {
  const id = await placeOrder(1000);
  assert.strictEqual((await move(id, { status: 'lost' })).status, 400);
  assert.strictEqual((await move(id, { status: 'placed' })).status, 400);
  assert.strictEqual((await move(999999, { status: 'shipped', courier_name: 'Courier One' })).status, 404);
});

test('a refused order can only be returned', async () => {
  const id = await placeOrder(1000);
  await moveOk(id, { status: 'shipped', courier_name: 'Courier One' });
  await moveOk(id, { status: 'refused', note: 'customer not home' });
  assert.strictEqual((await move(id, { status: 'cash_collected', amount_collected_minor: 1000 })).status, 409);
  await moveOk(id, { status: 'returned' });
  const res = await move(id, { status: 'shipped', courier_name: 'Courier One' });
  assert.strictEqual(res.status, 409);
  assert.deepStrictEqual((await res.json()).allowed, []);
});

test('changing a status needs the admin key', async () => {
  const id = await placeOrder(1000);
  const res = await move(id, { status: 'shipped', courier_name: 'Courier One' }, { 'content-type': 'application/json' });
  assert.strictEqual(res.status, 401);
});

test('a short collection is flagged', async () => {
  const id = await placeOrder(2000);
  await moveOk(id, { status: 'shipped', courier_name: 'Courier One' });
  await moveOk(id, { status: 'delivered' });
  const collected = await moveOk(id, { status: 'cash_collected', amount_collected_minor: 1500 });
  assert.strictEqual(collected.collection.amount_mismatch, true);
});

test('outstanding cash adds up and leaves refused and finished orders out', async () => {
  await ctx.pool.query('truncate orders restart identity cascade');

  const inTransitA = await placeOrder(5000);
  await moveOk(inTransitA, { status: 'shipped', courier_name: 'Courier One' });

  const inTransitB = await placeOrder(3000);
  await moveOk(inTransitB, { status: 'shipped', courier_name: 'Courier Two' });
  await moveOk(inTransitB, { status: 'delivered' });

  const withCourier = await placeOrder(2000);
  await moveOk(withCourier, { status: 'shipped', courier_name: 'Courier One' });
  await moveOk(withCourier, { status: 'delivered' });
  await moveOk(withCourier, { status: 'cash_collected', amount_collected_minor: 1500 });

  const refused = await placeOrder(4000);
  await moveOk(refused, { status: 'shipped', courier_name: 'Courier Two' });
  await moveOk(refused, { status: 'refused' });
  await moveOk(refused, { status: 'returned' });

  const finished = await placeOrder(1000);
  await moveOk(finished, { status: 'shipped', courier_name: 'Courier One' });
  await moveOk(finished, { status: 'delivered' });
  await moveOk(finished, { status: 'cash_collected', amount_collected_minor: 1000 });
  await moveOk(finished, { status: 'cash_handed_over', received_by: 'Shop Owner' });

  await placeOrder(7000); // still placed, nothing owed yet

  const res = await fetch(`${ctx.baseUrl}/orders/outstanding-cash`, { headers: ADMIN });
  assert.strictEqual(res.status, 200);
  assert.deepStrictEqual(await res.json(), {
    currencies: [
      {
        currency: 'EUR',
        in_transit: { orders: 2, amount_minor: 8000 },
        with_couriers: { orders: 1, amount_minor: 1500 },
        mismatches: 1,
      },
    ],
  });
});
