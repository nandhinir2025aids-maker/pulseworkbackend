import { Router } from 'express';
import { z } from 'zod';
import {
  createTask,
  deleteTask,
  deleteTaskAttachment,
  getDashboardStats,
  getTaskAttachment,
  getTaskById,
  getTasks,
  updateTask,
  uploadTaskAttachment,
} from '../controllers/taskController.js';
import { authorizeRoles, protect } from '../middleware/authMiddleware.js';
import { validate } from '../middleware/validateMiddleware.js';
import { uploadSingleAttachment } from '../middleware/uploadMiddleware.js';

const router = Router();

const createTaskSchema = z.object({
  title: z
    .string({ required_error: 'Title is required' })
    .trim()
    .min(3, 'Title must be 3-120 characters')
    .max(120, 'Title must be 3-120 characters'),
  description: z
    .string()
    .trim()
    .max(5000, 'Description cannot exceed 5000 characters')
    .optional()
    .default(''),
  priority: z.enum(['Low', 'Medium', 'High']).optional().default('Medium'),
  status: z.enum(['Pending', 'In Progress', 'Completed']).optional().default('Pending'),
  dueDate: z
    .string({ required_error: 'Due date is required' })
    .refine((val) => !Number.isNaN(Date.parse(val)), 'Please provide a valid due date'),
  assignedTo: z.string().nullable().optional(),
});

const updateTaskSchema = z.object({
  title: z
    .string()
    .trim()
    .min(3, 'Title must be 3-120 characters')
    .max(120, 'Title must be 3-120 characters')
    .optional(),
  description: z
    .string()
    .trim()
    .max(5000, 'Description cannot exceed 5000 characters')
    .optional(),
  priority: z.enum(['Low', 'Medium', 'High']).optional(),
  status: z.enum(['Pending', 'In Progress', 'Completed']).optional(),
  dueDate: z
    .string()
    .refine((val) => !Number.isNaN(Date.parse(val)), 'Please provide a valid due date')
    .optional(),
  assignedTo: z.string().nullable().optional(),
});

router.use(protect);

router.get('/stats', getDashboardStats);
router.get('/', getTasks);
router.post('/', validate(createTaskSchema), createTask);
router.get('/:id', getTaskById);
router.put('/:id', validate(updateTaskSchema), updateTask);
router.delete('/:id', authorizeRoles('ADMIN'), deleteTask);

router.post('/:id/attachments', uploadSingleAttachment, uploadTaskAttachment);
router.get('/:id/attachments/:attachmentId', getTaskAttachment);
router.delete('/:id/attachments/:attachmentId', deleteTaskAttachment);

export default router;

