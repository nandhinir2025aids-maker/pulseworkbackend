import { Server } from 'socket.io';
import User from '../models/User.js';
import Message from '../models/Message.js';
import Notification from '../models/Notification.js';
import { verifyToken } from '../utils/jwt.js';
import logger from '../utils/logger.js';

let ioInstance = null;
const onlineUsers = new Map(); // userId -> Set<socketId>

const parseCookies = (cookieHeader = '') => {
  const cookies = {};
  cookieHeader.split(';').forEach((part) => {
    const idx = part.indexOf('=');
    if (idx > 0) {
      const key = part.slice(0, idx).trim();
      const val = decodeURIComponent(part.slice(idx + 1).trim());
      cookies[key] = val;
    }
  });
  return cookies;
};

export const getOnlineUserIds = () => Array.from(onlineUsers.keys());

export const emitToUser = (userId, event, payload) => {
  if (!ioInstance || !userId) return;
  ioInstance.to(`user:${userId.toString()}`).emit(event, payload);
};

export const emitActivityUpdate = (activity, targetUserIds = []) => {
  if (!ioInstance || !activity) return;

  // Broadcast to admins and specifically involved users only (respecting RBAC)
  ioInstance.to('role:ADMIN').emit('activityCreated', activity);
  const sent = new Set();
  targetUserIds.forEach((id) => {
    if (id && !sent.has(id.toString())) {
      sent.add(id.toString());
      ioInstance.to(`user:${id.toString()}`).emit('activityCreated', activity);
    }
  });
};

export const initSocketServer = (httpServer) => {
  const allowedOrigins = [
    process.env.CLIENT_URL || 'http://localhost:5173',
    'https://pulseworkbackend.onrender.com',
  ];

  ioInstance = new Server(httpServer, {
    cors: {
      origin: allowedOrigins,
      credentials: true,
    },
  });

  // Authenticate every socket connection via JWT (HttpOnly cookie or auth handshake)
  ioInstance.use(async (socket, next) => {
    try {
      const cookies = parseCookies(socket.handshake.headers?.cookie || '');
      const token = cookies.token || socket.handshake.auth?.token;

      if (!token) {
        return next(new Error('Authentication required for Socket.IO connection'));
      }

      const decoded = verifyToken(token);
      const user = await User.findById(decoded.userId);

      if (!user) {
        return next(new Error('User not found'));
      }

      if (!user.isActive) {
        return next(new Error('Account is deactivated'));
      }

      socket.user = user;
      next();
    } catch (error) {
      logger.warn('Socket.IO authentication rejected', {
        action: 'SOCKET_AUTH_FAILED',
        reason: error.message,
      });
      next(new Error('Invalid or expired authentication token'));
    }
  });

  ioInstance.on('connection', (socket) => {
    const userId = socket.user._id.toString();

    // Join personal room and role room
    socket.join(`user:${userId}`);
    if (socket.user.role === 'ADMIN') {
      socket.join('role:ADMIN');
    }

    if (!onlineUsers.has(userId)) {
      onlineUsers.set(userId, new Set());
    }
    onlineUsers.get(userId).add(socket.id);

    ioInstance.emit('onlineUsers', getOnlineUserIds());

    logger.info('Socket connected', {
      action: 'SOCKET_CONNECT',
      userId,
      role: socket.user.role,
    });

    socket.on('sendMessage', async (payload, callback) => {
      try {
        const senderDoc = await User.findById(userId);
        if (!senderDoc || !senderDoc.isActive) {
          socket.disconnect(true);
          return callback?.({ success: false, message: 'Account deactivated' });
        }

        const receiverId = payload?.receiverId;
        const content = typeof payload?.content === 'string' ? payload.content.trim() : '';

        if (!receiverId || !content || content.length > 2000) {
          return callback?.({
            success: false,
            message: 'Valid receiver and message (1-2000 characters) are required.',
          });
        }

        if (receiverId === userId) {
          return callback?.({
            success: false,
            message: 'Cannot send a private message to yourself.',
          });
        }

        const receiver = await User.findById(receiverId);
        if (!receiver || !receiver.isActive) {
          return callback?.({
            success: false,
            message: 'Recipient user not found or inactive.',
          });
        }

        const message = await Message.create({
          sender: userId,
          receiver: receiverId,
          content,
        });

        const populatedMessage = await Message.findById(message._id)
          .populate('sender', 'name email role')
          .populate('receiver', 'name email role');

        emitToUser(receiverId, 'receiveMessage', populatedMessage);
        emitToUser(userId, 'receiveMessage', populatedMessage);

        if (receiver.notificationPreferences?.directMessages !== false) {
          const notification = await Notification.create({
            recipient: receiverId,
            actor: userId,
            type: 'NEW_MESSAGE',
            title: 'New direct message',
            message: `${senderDoc.name}: ${content.slice(0, 80)}${content.length > 80 ? '...' : ''}`,
          });

          const populatedNotification = await Notification.findById(notification._id)
            .populate('actor', 'name email role');
          emitToUser(receiverId, 'newNotification', populatedNotification);
        }

        callback?.({ success: true, data: populatedMessage });
      } catch (error) {
        logger.error('Socket sendMessage error', {
          action: 'SOCKET_SEND_MESSAGE_ERROR',
          userId,
          error: error.message,
        });
        callback?.({ success: false, message: 'Failed to send message' });
      }
    });

    socket.on('disconnect', async () => {
      const userSockets = onlineUsers.get(userId);
      if (userSockets) {
        userSockets.delete(socket.id);
        if (userSockets.size === 0) {
          onlineUsers.delete(userId);
          await User.findByIdAndUpdate(userId, { lastSeen: new Date() }).catch(() => {});
        }
      }
      ioInstance.emit('onlineUsers', getOnlineUserIds());
    });
  });

  return ioInstance;
};

export const disconnectUserSockets = (userId) => {
  if (!ioInstance || !userId) return;
  const userSockets = onlineUsers.get(userId.toString());
  if (!userSockets) return;
  userSockets.forEach((socketId) => {
    const s = ioInstance.sockets.sockets.get(socketId);
    s?.disconnect(true);
  });
  onlineUsers.delete(userId.toString());
  ioInstance.emit('onlineUsers', getOnlineUserIds());
};

