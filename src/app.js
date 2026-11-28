const path = require('path');
const express = require('express');
const { requestLogger } = require('./middleware/request-logger');

function createApp() {
  const app = express();
  app.disable('x-powered-by');

  app.use(requestLogger);
  app.use(express.static(path.join(__dirname, '..', 'public')));

  // liveness: the process is up and can answer
  app.get('/health', (req, res) => {
    res.status(200).json({ status: 'ok', version: process.env.APP_VERSION || 'dev' });
  });

  // readiness: the service can take traffic
  // the database check gets added once orders are stored in Postgres
  app.get('/ready', (req, res) => {
    res.status(200).json({ status: 'ready' });
  });

  return app;
}

module.exports = { createApp };
