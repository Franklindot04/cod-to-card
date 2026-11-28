const fs = require('fs');
const path = require('path');
const logger = require('./logger');

// any fixed number works, it only has to be the same for every replica
const LOCK_ID = 7243001;
const MIGRATIONS_DIR = path.join(__dirname, '..', 'migrations');

async function migrate(pool) {
  const client = await pool.connect();
  try {
    // only one replica runs migrations at a time, the others wait here
    await client.query('select pg_advisory_lock($1)', [LOCK_ID]);
    await client.query(`
      create table if not exists schema_migrations (
        name       text primary key,
        applied_at timestamptz not null default now()
      )`);

    const files = fs.readdirSync(MIGRATIONS_DIR).filter((f) => f.endsWith('.sql')).sort();
    const { rows } = await client.query('select name from schema_migrations');
    const applied = new Set(rows.map((r) => r.name));

    for (const file of files) {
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
    await client.query('select pg_advisory_unlock($1)', [LOCK_ID]).catch(() => {});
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
