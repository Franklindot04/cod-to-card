const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const path = require('path');
const { Pool } = require('pg');
const { migrate } = require('../src/migrate');

const TEST_DATABASE_URL = process.env.TEST_DATABASE_URL || 'postgres://cod:cod@localhost:5433/cod_test';
const LAST = fs.readdirSync(path.join(__dirname, '..', 'migrations')).filter((f) => f.endsWith('.sql')).sort().pop();

function pools() {
  return {
    writable: new Pool({ connectionString: TEST_DATABASE_URL, max: 1 }),
    readOnly: new Pool({ connectionString: TEST_DATABASE_URL, max: 1, options: '-c default_transaction_read_only=on' }),
  };
}

test('a read-only database with every migration applied starts without writing', async () => {
  const { writable, readOnly } = pools();
  try {
    await migrate(writable);
    const { rows } = await readOnly.query('show transaction_read_only');
    assert.strictEqual(rows[0].transaction_read_only, 'on');
    await migrate(readOnly);
  } finally {
    await writable.end();
    await readOnly.end();
  }
});

test('a read-only database with a missing migration refuses to start', async () => {
  const { writable, readOnly } = pools();
  try {
    await migrate(writable);
    await writable.query('delete from schema_migrations where name = $1', [LAST]);
    await assert.rejects(migrate(readOnly), (err) => err.message.includes(`migrations are missing: ${LAST}`));
  } finally {
    await writable.query('insert into schema_migrations (name) values ($1) on conflict do nothing', [LAST]);
    await writable.end();
    await readOnly.end();
  }
});
