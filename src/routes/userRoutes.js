import { Router } from 'express';
import { z } from 'zod';
import {
  changeOwnPassword,
  getAllUsers,
  getUserById,
  getUserDirectory,
  updateOwnProfile,
  updateUserRole,
  updateUserStatus,
} from '../controllers/userController.js';
import { authorizeRoles, protect } from '../middleware/authMiddleware.js';
import { validate } from '../middleware/validateMiddleware.js';

const router = Router();

const roleSchema = z.object({
  role: z.enum(['ADMIN', 'MEMBER'], {
    required_error: 'Role must be ADMIN or MEMBER',
  }),
});

const statusSchema = z.object({
  isActive: z.boolean({ required_error: 'isActive boolean is required' }),
});

const profileSchema = z.object({
  name: z.string().trim().min(2, 'Name must be at least 2 characters').max(80).optional(),
  jobTitle: z.string().trim().max(80).optional(),
  department: z.string().trim().max(80).optional(),
  notificationPreferences: z
    .object({
      emailNotifications: z.boolean().optional(),
      taskAssignments: z.boolean().optional(),
      taskUpdates: z.boolean().optional(),
      directMessages: z.boolean().optional(),
    })
    .optional(),
});

const changePasswordSchema = z
  .object({
    currentPassword: z.string().min(1, 'Current password is required'),
    newPassword: z
      .string()
      .min(6, 'New password must be at least 6 characters')
      .max(100, 'Password cannot exceed 100 characters'),
    confirmNewPassword: z.string().min(1, 'Please confirm your new password'),
  })
  .refine((data) => data.newPassword === data.confirmNewPassword, {
    message: 'New passwords do not match',
    path: ['confirmNewPassword'],
  });

router.use(protect);

router.get('/directory', getUserDirectory);
router.put('/profile', validate(profileSchema), updateOwnProfile);
router.put('/change-password', validate(changePasswordSchema), changeOwnPassword);

router.get('/', authorizeRoles('ADMIN'), getAllUsers);
router.get('/:id', getUserById);
router.patch('/:id/role', authorizeRoles('ADMIN'), validate(roleSchema), updateUserRole);
router.patch('/:id/status', authorizeRoles('ADMIN'), validate(statusSchema), updateUserStatus);

export default router;

