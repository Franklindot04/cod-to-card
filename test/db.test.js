const test = require('node:test');
const assert = require('node:assert');
const { poolConfig } = require('../src/db');

const CA = '-----BEGIN CERTIFICATE-----\nexample\n-----END CERTIFICATE-----\n';

test('a verified connection uses the default trust list when no extra authority is given', () => {
  const config = poolConfig('postgres://u:p@db.example:5432/app?sslmode=verify-full', { ca: null });
  assert.deepStrictEqual(config.ssl, { rejectUnauthorized: true });
  assert.ok(!config.connectionString.includes('sslmode'));
});

test('an extra authority is trusted for a verified connection', () => {
  const config = poolConfig('postgres://u:p@db.example:5432/app?sslmode=require', { ca: CA });
  assert.deepStrictEqual(config.ssl, { rejectUnauthorized: true, ca: CA });
});

test('an extra authority does not turn on tls by itself', () => {
  assert.strictEqual(poolConfig('postgres://u:p@db.example/app?sslmode=disable', { ca: CA }).ssl, false);
  assert.strictEqual(poolConfig('postgres://u:p@db.example/app', { ca: CA }).ssl, false);
});
