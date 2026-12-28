// Set test env before loading app modules so dotenv/logger respect test mode
process.env.NODE_ENV = 'test';
process.env.APP_VERSION = '1.0.0-test';
process.env.JWT_SECRET = 'test-secret-key-at-least-32-chars-long';

const { describe, it } = require('node:test');
const assert = require('node:assert/strict');
const jwt = require('jsonwebtoken');
const request = require('supertest');
const app = require('../src/app');
const User = require('../src/models/User');
const Task = require('../src/models/Task');

const validToken = jwt.sign(
  { sub: '507f1f77bcf86cd799439011', email: 'ajay@example.com', role: 'user' },
  process.env.JWT_SECRET,
  { expiresIn: '1h' }
);

const expiredToken = jwt.sign(
  { sub: '507f1f77bcf86cd799439011', email: 'ajay@example.com', role: 'user' },
  process.env.JWT_SECRET,
  { expiresIn: '-1s' }
);

describe('Service & health endpoints', () => {
  it('GET / returns service metadata and Helmet header', async () => {
    const res = await request(app).get('/');
    assert.equal(res.status, 200);
    assert.equal(res.body.service, 'nexu-serverrescue-api');
    assert.equal(res.body.version, '1.0.0-test');
    assert.equal(res.headers['x-content-type-options'], 'nosniff');
  });

  it('GET /health/live returns 200 ok', async () => {
    const res = await request(app).get('/health/live');
    assert.equal(res.status, 200);
    assert.equal(res.body.status, 'ok');
    assert.equal(res.body.version, '1.0.0-test');
    assert.equal(typeof res.body.uptimeSeconds, 'number');
  });

  it('GET /health returns 503 degraded when DB is disconnected', async () => {
    const res = await request(app).get('/health');
    assert.equal(res.status, 503);
    assert.equal(res.body.status, 'degraded');
    assert.equal(res.body.database, 'disconnected');
  });

  it('GET /unknown-route returns 404 JSON', async () => {
    const res = await request(app).get('/unknown-route');
    assert.equal(res.status, 404);
    assert.match(res.body.error, /Route not found/);
  });
});

describe('Auth & validation guards', () => {
  it('POST /api/auth/register rejects invalid fields with 400', async () => {
    const res = await request(app)
      .post('/api/auth/register')
      .send({ name: 'A', email: 'not-an-email', password: '123' });

    assert.equal(res.status, 400);
    assert.equal(res.body.error, 'Validation failed');
    const fields = res.body.details.map((d) => d.field);
    assert.ok(fields.includes('name'));
    assert.ok(fields.includes('email'));
    assert.ok(fields.includes('password'));
  });

  it('POST /api/auth/login rejects malformed JSON with 400', async () => {
    const res = await request(app)
      .post('/api/auth/login')
      .set('Content-Type', 'application/json')
      .send('{bad json');

    assert.equal(res.status, 400);
    assert.equal(res.body.error, 'Invalid JSON payload');
  });

  it('GET /api/tasks rejects missing token with 401', async () => {
    const res = await request(app).get('/api/tasks');
    assert.equal(res.status, 401);
    assert.equal(res.body.error, 'Authentication token required');
  });

  it('GET /api/tasks rejects malformed token with 401', async () => {
    const res = await request(app)
      .get('/api/tasks')
      .set('Authorization', 'Bearer invalid.token.value');

    assert.equal(res.status, 401);
    assert.equal(res.body.error, 'Invalid token');
  });

  it('GET /api/tasks rejects expired token with 401', async () => {
    const res = await request(app)
      .get('/api/tasks')
      .set('Authorization', `Bearer ${expiredToken}`);

    assert.equal(res.status, 401);
    assert.equal(res.body.error, 'Token expired');
  });

  it('GET /api/tasks/:id rejects invalid ObjectId with 400', async () => {
    const res = await request(app)
      .get('/api/tasks/not-an-id')
      .set('Authorization', `Bearer ${validToken}`);

    assert.equal(res.status, 400);
    assert.equal(res.body.error, 'Validation failed');
  });

  it('POST /api/tasks rejects short title with 400', async () => {
    const res = await request(app)
      .post('/api/tasks')
      .set('Authorization', `Bearer ${validToken}`)
      .send({ title: 'hi' });

    assert.equal(res.status, 400);
    assert.equal(res.body.error, 'Validation failed');
  });

  it('PATCH /api/tasks/:id rejects empty update body with 400', async () => {
    const res = await request(app)
      .patch('/api/tasks/507f1f77bcf86cd799439011')
      .set('Authorization', `Bearer ${validToken}`)
      .send({});

    assert.equal(res.status, 400);
    assert.ok(
      res.body.details.some((d) => d.message.includes('At least one field'))
    );
  });
});

describe('Mongoose models', () => {
  it('User normalizes email and hides password and __v in JSON', async () => {
    const user = new User({
      name: 'Ajay',
      email: 'AJAY@Example.com',
      password: 'password123',
    });

    await user.validate();
    const json = user.toJSON();
    assert.equal(json.email, 'ajay@example.com');
    assert.equal('password' in json, false);
    assert.equal('__v' in json, false);
  });

  it('Task rejects invalid title and status via async validate()', async () => {
    const task = new Task({
      title: 'x',
      status: 'invalid',
      owner: '507f1f77bcf86cd799439011',
    });

    await assert.rejects(
      () => task.validate(),
      (err) =>
        err.name === 'ValidationError' &&
        Boolean(err.errors.title) &&
        Boolean(err.errors.status)
    );
  });
});
