const LEVELS = { error: 0, warn: 1, info: 2, debug: 3 };

function activeLevel() {
  const name = (process.env.LOG_LEVEL || 'info').toLowerCase();
  return name in LEVELS ? name : 'info';
}

function log(level, message, fields = {}) {
  if (LEVELS[level] > LEVELS[activeLevel()]) return;

  const line = JSON.stringify({
    time: new Date().toISOString(),
    level,
    message,
    ...fields,
  });

  const out = level === 'error' ? process.stderr : process.stdout;
  out.write(line + '\n');
}

module.exports = {
  error: (message, fields) => log('error', message, fields),
  warn: (message, fields) => log('warn', message, fields),
  info: (message, fields) => log('info', message, fields),
  debug: (message, fields) => log('debug', message, fields),
};
