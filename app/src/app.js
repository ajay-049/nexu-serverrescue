const express = require('express');
const helmet = require('helmet');
const cors = require('cors');
const { env } = require('./config/env');
const requestLogger = require('./middleware/requestLogger');
const { notFoundHandler, errorHandler } = require('./middleware/errorHandler');
const healthRoutes = require('./routes/health');
const authRoutes = require('./routes/auth');
const taskRoutes = require('./routes/tasks');

const app = express();

// Trust first proxy (Nginx) so req.ip reflects the real client IP
app.set('trust proxy', 1);

app.use(helmet());
app.use(cors());
app.use(express.json({ limit: '100kb' }));
app.use(requestLogger);

app.get('/', (_req, res) => {
  res.status(200).json({
    service: 'nexu-serverrescue-api',
    version: env.appVersion,
    environment: env.nodeEnv,
    endpoints: {
      liveness: '/health/live',
      health: '/health',
      auth: '/api/auth',
      tasks: '/api/tasks',
    },
  });
});

app.use('/health', healthRoutes);
app.use('/api/auth', authRoutes);
app.use('/api/tasks', taskRoutes);

app.use(notFoundHandler);
app.use(errorHandler);

module.exports = app;
