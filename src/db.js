const { Pool } = require('pg');

// sslmode in the url is turned into explicit settings, so the behaviour does not
// depend on how the driver reads it. anything other than "disable" means an
// encrypted connection with the server certificate verified.
function poolConfig(databaseUrl) {
  const url = new URL(databaseUrl);
  const sslmode = url.searchParams.get('sslmode');
  url.searchParams.delete('sslmode');

  return {
    connectionString: url.toString(),
    ssl: sslmode && sslmode !== 'disable' ? { rejectUnauthorized: true } : false,
    max: 5,
    connectionTimeoutMillis: 3000,
    idleTimeoutMillis: 30000,
  };
}

function createPool(databaseUrl) {
  return new Pool(poolConfig(databaseUrl));
}

module.exports = { createPool, poolConfig };
