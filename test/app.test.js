const { test, before, after } = require('node:test');
const assert = require('node:assert');
const { createApp } = require('../src/app');
const { createPool } = require('../src/db');
const { startTestApp, listen } = require('./helpers');

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;

let ctx;

before(async () => {
  ctx = await startTestApp();
});

after(async () => {
  await ctx.stop();
});

test('GET /health returns ok with a version', async () => {
  const res = await fetch(`${ctx.baseUrl}/health`);
  assert.strictEqual(res.status, 200);
  const body = await res.json();
  assert.strictEqual(body.status, 'ok');
  assert.strictEqual(typeof body.version, 'string');
});

test('GET /ready returns ready when the database answers', async () => {
  const res = await fetch(`${ctx.baseUrl}/ready`);
  assert.strictEqual(res.status, 200);
  assert.deepStrictEqual(await res.json(), { status: 'ready' });
});

test('GET /ready returns 503 when the database cannot be reached', async () => {
  const pool = createPool('postgres://nobody:nothing@127.0.0.1:1/none');
  const http = await listen(createApp({ pool }));
  try {
    const res = await fetch(`${http.baseUrl}/ready`);
    assert.strictEqual(res.status, 503);
    assert.deepStrictEqual(await res.json(), { status: 'not_ready', reason: 'database' });
  } finally {
    await http.close();
    await pool.end();
  }
});

test('every response carries a generated request id', async () => {
  const res = await fetch(`${ctx.baseUrl}/health`);
  assert.match(res.headers.get('x-request-id'), UUID);
});

test('a safe request id from the caller is returned unchanged', async () => {
  const res = await fetch(`${ctx.baseUrl}/health`, { headers: { 'x-request-id': 'test-123' } });
  assert.strictEqual(res.headers.get('x-request-id'), 'test-123');
});

test('an unsafe request id is replaced with a generated one', async () => {
  const res = await fetch(`${ctx.baseUrl}/health`, { headers: { 'x-request-id': 'bad id!' } });
  assert.match(res.headers.get('x-request-id'), UUID);
});

test('an unknown path returns 404', async () => {
  const res = await fetch(`${ctx.baseUrl}/nope`);
  assert.strictEqual(res.status, 404);
});

test('the order list page is served at the root', async () => {
  const res = await fetch(`${ctx.baseUrl}/`);
  assert.strictEqual(res.status, 200);
  assert.match(await res.text(), /<title>Orders<\/title>/);
});
