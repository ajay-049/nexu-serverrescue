const express = require('express');
const { z } = require('zod');
const Task = require('../models/Task');
const { authenticate } = require('../middleware/auth');
const validate = require('../middleware/validate');
const { AppError } = require('../middleware/errorHandler');

const router = express.Router();

const objectIdParamSchema = z.object({
  id: z.string().regex(/^[0-9a-fA-F]{24}$/, 'Invalid task ID format'),
});

const listQuerySchema = z.object({
  status: z.enum(['open', 'in_progress', 'resolved']).optional(),
  priority: z.enum(['low', 'medium', 'high']).optional(),
});

const createTaskSchema = z.object({
  title: z.string().trim().min(3).max(120),
  description: z.string().trim().max(1000).optional(),
  status: z.enum(['open', 'in_progress', 'resolved']).optional(),
  priority: z.enum(['low', 'medium', 'high']).optional(),
});

const updateTaskSchema = z
  .object({
    title: z.string().trim().min(3).max(120).optional(),
    description: z.string().trim().max(1000).optional(),
    status: z.enum(['open', 'in_progress', 'resolved']).optional(),
    priority: z.enum(['low', 'medium', 'high']).optional(),
  })
  .refine((data) => Object.keys(data).length > 0, {
    message: 'At least one field must be provided for update',
  });

function buildScopeFilter(user, extra = {}) {
  if (user.role === 'admin') {
    return { ...extra };
  }
  return { ...extra, owner: user.id };
}

router.use(authenticate);

router.get('/', validate(listQuerySchema, 'query'), async (req, res) => {
  const { status, priority } = req.validated.query;
  const extra = {};
  if (status) extra.status = status;
  if (priority) extra.priority = priority;

  const filter = buildScopeFilter(req.user, extra);
  const tasks = await Task.find(filter).sort({ createdAt: -1 });

  res.status(200).json({
    count: tasks.length,
    tasks: tasks.map((t) => t.toJSON()),
  });
});

router.get('/:id', validate(objectIdParamSchema, 'params'), async (req, res) => {
  const filter = buildScopeFilter(req.user, { _id: req.validated.params.id });
  const task = await Task.findOne(filter);
  if (!task) {
    throw new AppError(404, 'Task not found');
  }

  res.status(200).json({ task: task.toJSON() });
});

router.post('/', validate(createTaskSchema), async (req, res) => {
  const { title, description, status, priority } = req.body;
  const task = await Task.create({
    title,
    description,
    status,
    priority,
    owner: req.user.id,
  });

  res.status(201).json({ task: task.toJSON() });
});

router.patch(
  '/:id',
  validate(objectIdParamSchema, 'params'),
  validate(updateTaskSchema),
  async (req, res) => {
    const filter = buildScopeFilter(req.user, { _id: req.validated.params.id });
    const task = await Task.findOneAndUpdate(filter, req.body, {
      returnDocument: 'after',
      runValidators: true,
    });

    if (!task) {
      throw new AppError(404, 'Task not found');
    }

    res.status(200).json({ task: task.toJSON() });
  }
);

router.delete('/:id', validate(objectIdParamSchema, 'params'), async (req, res) => {
  const filter = buildScopeFilter(req.user, { _id: req.validated.params.id });
  const task = await Task.findOneAndDelete(filter);
  if (!task) {
    throw new AppError(404, 'Task not found');
  }

  res.status(200).json({ deleted: true, id: task._id.toString() });
});

module.exports = router;
