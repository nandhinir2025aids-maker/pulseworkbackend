import { Router } from 'express';
import { z } from 'zod';
import rateLimit from 'express-rate-limit';
import { askDocuments, getAiStatus, summarizeTask } from '../controllers/aiController.js';
import { protect } from '../middleware/authMiddleware.js';
import { validate } from '../middleware/validateMiddleware.js';

const router = Router();

const aiLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  max: 30,
  standardHeaders: true,
  legacyHeaders: false,
  message: {
    success: false,
    message: 'AI rate limit reached. Please wait a few minutes before retrying.',
  },
});

const summarizeSchema = z.object({
  taskId: z.string().optional(),
  title: z.string().trim().max(120).optional(),
  description: z.string().trim().max(5000).optional().default(''),
  priority: z.enum(['Low', 'Medium', 'High']).optional(),
  status: z.enum(['Pending', 'In Progress', 'Completed']).optional(),
});

const askSchema = z.object({
  taskId: z.string({ required_error: 'taskId is required' }).min(1, 'taskId is required'),
  question: z
    .string({ required_error: 'Question is required' })
    .trim()
    .min(3, 'Please enter a question (at least 3 characters)')
    .max(500, 'Question cannot exceed 500 characters'),
});

router.use(protect);

router.get('/status', getAiStatus);
router.post('/summarize', aiLimiter, validate(summarizeSchema), summarizeTask);
router.post('/ask', aiLimiter, validate(askSchema), askDocuments);

export default router;

