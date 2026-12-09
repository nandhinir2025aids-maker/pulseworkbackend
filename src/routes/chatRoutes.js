import { Router } from 'express';
import { z } from 'zod';
import {
  getConversations,
  getMessagesWithUser,
  sendMessageRest,
} from '../controllers/chatController.js';
import { protect } from '../middleware/authMiddleware.js';
import { validate } from '../middleware/validateMiddleware.js';

const router = Router();

const sendMessageSchema = z.object({
  content: z
    .string({ required_error: 'Message content is required' })
    .trim()
    .min(1, 'Message cannot be empty')
    .max(2000, 'Message cannot exceed 2000 characters'),
});

router.use(protect);

router.get('/conversations', getConversations);
router.get('/messages/:userId', getMessagesWithUser);
router.post('/messages/:userId', validate(sendMessageSchema), sendMessageRest);

export default router;

