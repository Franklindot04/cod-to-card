const { Pool } = require('pg');

// sslmode in the url is turned into explicit settings, so the behaviour does not
// depend on how the driver reads it. anything other than "disable" means an
// encrypted connection with the server certificate verified.
//
// some managed databases sign their certificates with their own authority, which
// is not in the list node trusts by default. DATABASE_CA_CERT holds that
// authority's certificate in PEM form. when it is set, only that authority is
// trusted for the database connection, and verification stays on.
function poolConfig(databaseUrl, { ca = process.env.DATABASE_CA_CERT } = {}) {
  const url = new URL(databaseUrl);
  const sslmode = url.searchParams.get('sslmode');
  url.searchParams.delete('sslmode');

  const verify = sslmode && sslmode !== 'disable';

  return {
    connectionString: url.toString(),
    ssl: verify ? { rejectUnauthorized: true, ...(ca ? { ca } : {}) } : false,
    max: 5,
    connectionTimeoutMillis: 3000,
    idleTimeoutMillis: 30000,
  };
}

function createPool(databaseUrl) {
  return new Pool(poolConfig(databaseUrl));
}

module.exports = { createPool, poolConfig };
