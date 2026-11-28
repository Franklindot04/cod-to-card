const { test, before, after } = require('node:test');
const assert = require('node:assert');
const { createApp } = require('../src/app');

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;

let server;
let baseUrl;

before(async () => {
  // keep the test output quiet, request lines are logged at info level
  process.env.LOG_LEVEL = 'error';
  await new Promise((resolve) => {
    server = createApp().listen(0, resolve);
  });
  baseUrl = `http://127.0.0.1:${server.address().port}`;
});

after(async () => {
  server.closeAllConnections();
  await new Promise((resolve) => server.close(resolve));
});

test('GET /health returns ok', async () => {
  const res = await fetch(`${baseUrl}/health`);
  assert.strictEqual(res.status, 200);
  const body = await res.json();
  assert.strictEqual(body.status, 'ok');
  assert.strictEqual(typeof body.version, 'string');
});

test('GET /ready returns ready', async () => {
  const res = await fetch(`${baseUrl}/ready`);
  assert.strictEqual(res.status, 200);
  assert.deepStrictEqual(await res.json(), { status: 'ready' });
});

test('every response carries a generated request id', async () => {
  const res = await fetch(`${baseUrl}/health`);
  assert.match(res.headers.get('x-request-id'), UUID);
});

test('a safe request id from the caller is returned unchanged', async () => {
  const res = await fetch(`${baseUrl}/health`, {
    headers: { 'x-request-id': 'test-123' },
  });
  assert.strictEqual(res.headers.get('x-request-id'), 'test-123');
});

test('an unsafe request id is replaced with a generated one', async () => {
  const res = await fetch(`${baseUrl}/health`, {
    headers: { 'x-request-id': 'bad id!' },
  });
  assert.match(res.headers.get('x-request-id'), UUID);
});

test('an unknown path returns 404', async () => {
  const res = await fetch(`${baseUrl}/nope`);
  assert.strictEqual(res.status, 404);
});

test('the order list page is served at the root', async () => {
  const res = await fetch(`${baseUrl}/`);
  assert.strictEqual(res.status, 200);
  assert.match(await res.text(), /<title>Orders<\/title>/);
});
