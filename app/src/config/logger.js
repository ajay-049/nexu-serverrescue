const fs = require('fs');
const path = require('path');
const { createLogger, format, transports } = require('winston');
const { env } = require('./env');

const loggerTransports = [
  new transports.Console({
    silent: env.nodeEnv === 'test',
  }),
];

if (env.nodeEnv !== 'test') {
  fs.mkdirSync(env.logDir, { recursive: true });

  loggerTransports.push(
    new transports.File({
      filename: path.join(env.logDir, 'app.log'),
      level: env.logLevel,
    }),
    new transports.File({
      filename: path.join(env.logDir, 'error.log'),
      level: 'error',
    })
  );
}

const logger = createLogger({
  level: env.logLevel,
  defaultMeta: {
    service: 'nexu-serverrescue-api',
    version: env.appVersion,
    env: env.nodeEnv,
  },
  format: format.combine(
    format.timestamp(),
    format.errors({ stack: true }),
    format.json()
  ),
  transports: loggerTransports,
});

module.exports = logger;
