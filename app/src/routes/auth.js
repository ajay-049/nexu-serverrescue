const express = require('express');
const jwt = require('jsonwebtoken');
const { z } = require('zod');
const User = require('../models/User');
const { env } = require('../config/env');
const { authenticate } = require('../middleware/auth');
const validate = require('../middleware/validate');
const { AppError } = require('../middleware/errorHandler');
const logger = require('../config/logger');

const router = express.Router();

const registerSchema = z.object({
  name: z.string().trim().min(2).max(80),
  email: z.string().trim().toLowerCase().pipe(z.email()),
  password: z.string().min(8).max(72),
});

const loginSchema = z.object({
  email: z.string().trim().toLowerCase().pipe(z.email()),
  password: z.string().min(1).max(72),
});

function signToken(user) {
  return jwt.sign(
    {
      sub: user._id.toString(),
      email: user.email,
      role: user.role,
    },
    env.jwtSecret,
    { expiresIn: env.jwtExpiresIn }
  );
}

router.post('/register', validate(registerSchema), async (req, res) => {
  const { name, email, password } = req.body;

  const existing = await User.findOne({ email });
  if (existing) {
    throw new AppError(409, 'Email is already registered');
  }

  // Always assign 'user' role to avoid privilege escalation via request body
  const user = await User.create({ name, email, password, role: 'user' });
  const token = signToken(user);

  logger.info('User registered', { userId: user._id.toString(), role: user.role });

  res.status(201).json({
    token,
    user: user.toJSON(),
  });
});

router.post('/login', validate(loginSchema), async (req, res) => {
  const { email, password } = req.body;

  const user = await User.findOne({ email }).select('+password');
  if (!user || !(await user.comparePassword(password))) {
    throw new AppError(401, 'Invalid email or password');
  }

  const token = signToken(user);

  logger.info('User logged in', { userId: user._id.toString() });

  res.status(200).json({
    token,
    user: user.toJSON(),
  });
});

router.get('/me', authenticate, async (req, res) => {
  const user = await User.findById(req.user.id);
  if (!user) {
    throw new AppError(404, 'User not found');
  }

  res.status(200).json({ user: user.toJSON() });
});

module.exports = router;
