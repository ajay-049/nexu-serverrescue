const express = require('express');
const { getDbStatus } = require('../config/db');
const { env } = require('../config/env');

const router = express.Router();

// Liveness check: confirms the Node.js process is responsive
router.get('/live', (_req, res) => {
  res.status(200).json({
    status: 'ok',
    version: env.appVersion,
    uptimeSeconds: Math.floor(process.uptime()),
    timestamp: new Date().toISOString(),
  });
});

// Readiness / full health check: includes MongoDB connection state
router.get('/', (_req, res) => {
  const dbStatus = getDbStatus();
  const isHealthy = dbStatus === 'connected';

  res.status(isHealthy ? 200 : 503).json({
    status: isHealthy ? 'ok' : 'degraded',
    service: 'nexu-serverrescue-api',
    version: env.appVersion,
    environment: env.nodeEnv,
    database: dbStatus,
    uptimeSeconds: Math.floor(process.uptime()),
    timestamp: new Date().toISOString(),
  });
});

module.exports = router;
