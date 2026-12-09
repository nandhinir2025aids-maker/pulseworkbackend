import mongoose from 'mongoose';
import Message from '../models/Message.js';
import User from '../models/User.js';
import Notification from '../models/Notification.js';
import { emitToUser, getOnlineUserIds } from '../sockets/socketHandler.js';

export const getConversations = async (req, res, next) => {
  try {
    const currentUserId = req.user._id.toString();
    const users = await User.find({
      _id: { $ne: req.user._id },
      isActive: true,
    })
      .select('name email role jobTitle lastSeen')
      .sort({ name: 1 });

    const messages = await Message.find({
      $or: [{ sender: req.user._id }, { receiver: req.user._id }],
    }).sort({ createdAt: -1 });

    const onlineSet = new Set(getOnlineUserIds());

    const conversations = users.map((u) => {
      const peerId = u._id.toString();
      const thread = messages.filter(
        (m) =>
          (m.sender.toString() === currentUserId && m.receiver.toString() === peerId) ||
          (m.sender.toString() === peerId && m.receiver.toString() === currentUserId)
      );
      const unreadCount = thread.filter(
        (m) => m.sender.toString() === peerId && !m.isRead
      ).length;

      return {
        user: {
          _id: u._id,
          name: u.name,
          email: u.email,
          role: u.role,
          jobTitle: u.jobTitle,
          lastSeen: u.lastSeen,
          isOnline: onlineSet.has(peerId),
        },
        lastMessage: thread[0] || null,
        unreadCount,
      };
    });

    res.status(200).json({
      success: true,
      onlineUserIds: getOnlineUserIds(),
      conversations,
    });
  } catch (error) {
    next(error);
  }
};

export const getMessagesWithUser = async (req, res, next) => {
  try {
    const { userId } = req.params;
    if (!mongoose.Types.ObjectId.isValid(userId)) {
      return res.status(400).json({ success: false, message: 'Invalid user ID.' });
    }

    const peer = await User.findById(userId).select('name email role isActive');
    if (!peer) {
      return res.status(404).json({ success: false, message: 'User not found.' });
    }

    await Message.updateMany(
      { sender: userId, receiver: req.user._id, isRead: false },
      { isRead: true }
    );

    const messages = await Message.find({
      $or: [
        { sender: req.user._id, receiver: userId },
        { sender: userId, receiver: req.user._id },
      ],
    })
      .populate('sender', 'name email role')
      .populate('receiver', 'name email role')
      .sort({ createdAt: 1 });

    res.status(200).json({
      success: true,
      peer,
      messages,
    });
  } catch (error) {
    next(error);
  }
};

export const sendMessageRest = async (req, res, next) => {
  try {
    const { userId } = req.params;
    const { content } = req.body;

    if (!mongoose.Types.ObjectId.isValid(userId)) {
      return res.status(400).json({ success: false, message: 'Invalid recipient ID.' });
    }

    if (userId === req.user._id.toString()) {
      return res.status(400).json({
        success: false,
        message: 'Cannot send a private message to yourself.',
      });
    }

    const receiver = await User.findById(userId);
    if (!receiver || !receiver.isActive) {
      return res.status(404).json({
        success: false,
        message: 'Recipient user not found or inactive.',
      });
    }

    const message = await Message.create({
      sender: req.user._id,
      receiver: userId,
      content: content.trim(),
    });

    const populated = await Message.findById(message._id)
      .populate('sender', 'name email role')
      .populate('receiver', 'name email role');

    emitToUser(userId, 'receiveMessage', populated);
    emitToUser(req.user._id, 'receiveMessage', populated);

    if (receiver.notificationPreferences?.directMessages !== false) {
      const notification = await Notification.create({
        recipient: userId,
        actor: req.user._id,
        type: 'NEW_MESSAGE',
        title: 'New direct message',
        message: `${req.user.name}: ${content.trim().slice(0, 80)}`,
      });
      const populatedNotif = await Notification.findById(notification._id).populate(
        'actor',
        'name email role'
      );
      emitToUser(userId, 'newNotification', populatedNotif);
    }

    res.status(201).json({
      success: true,
      message: populated,
    });
  } catch (error) {
    next(error);
  }
};

