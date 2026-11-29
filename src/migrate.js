const fs = require('fs');
const path = require('path');
const logger = require('./logger');

// any fixed number works, it only has to be the same for every replica
const LOCK_ID = 7243001;
const MIGRATIONS_DIR = path.join(__dirname, '..', 'migrations');

function migrationFiles() {
  return fs.readdirSync(MIGRATIONS_DIR).filter((f) => f.endsWith('.sql')).sort();
}

// a read-only database, such as a replica or the frozen side of a move between
// clouds, cannot take migrations. it can still serve reads when its schema is
// complete, so in that case the schema is only checked and nothing is written.
async function checkReadOnly(client) {
  const { rows } = await client.query("select to_regclass('schema_migrations') is not null as ready");
  const applied = new Set();
  if (rows[0].ready) {
    const result = await client.query('select name from schema_migrations');
    for (const row of result.rows) applied.add(row.name);
  }
  const missing = migrationFiles().filter((f) => !applied.has(f));
  if (missing.length > 0) {
    throw new Error(`the database is read-only and migrations are missing: ${missing.join(', ')}`);
  }
  logger.info('database is read-only and its schema is up to date, no migrations run');
}

async function migrate(pool) {
  const client = await pool.connect();
  let locked = false;
  try {
    const { rows } = await client.query('show transaction_read_only');
    if (rows[0].transaction_read_only === 'on') {
      await checkReadOnly(client);
      return;
    }

    // only one replica runs migrations at a time, the others wait here
    await client.query('select pg_advisory_lock($1)', [LOCK_ID]);
    locked = true;
    await client.query(`
      create table if not exists schema_migrations (
        name       text primary key,
        applied_at timestamptz not null default now()
      )`);

    const { rows: done } = await client.query('select name from schema_migrations');
    const applied = new Set(done.map((r) => r.name));

    for (const file of migrationFiles()) {
      if (applied.has(file)) continue;
      const sql = fs.readFileSync(path.join(MIGRATIONS_DIR, file), 'utf8');
      await client.query('begin');
      try {
        await client.query(sql);
        await client.query('insert into schema_migrations (name) values ($1)', [file]);
        await client.query('commit');
        logger.info('migration applied', { migration: file });
      } catch (err) {
        await client.query('rollback');
        throw new Error(`migration ${file} failed: ${err.message}`, { cause: err });
      }
    }
  } finally {
    if (locked) await client.query('select pg_advisory_unlock($1)', [LOCK_ID]).catch(() => {});
    client.release();
  }
}

module.exports = { migrate };

// allows running migrations on their own: npm run migrate
if (require.main === module) {
  const { createPool } = require('./db');
  const pool = createPool(process.env.DATABASE_URL);
  migrate(pool)
    .then(() => pool.end())
    .catch((err) => {
      logger.error('migration failed', { error: err.message });
      process.exit(1);
    });
}
