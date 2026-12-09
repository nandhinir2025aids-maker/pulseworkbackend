import mongoose from 'mongoose';
import User from '../models/User.js';
import Task from '../models/Task.js';
import logger from '../utils/logger.js';
import { disconnectUserSockets } from '../sockets/socketHandler.js';
import { recordActivity } from '../utils/workspaceEvents.js';

export const getAllUsers = async (req, res, next) => {
  try {
    const { search, role, status } = req.query;
    const filter = {};

    if (role && ['ADMIN', 'MEMBER'].includes(role)) {
      filter.role = role;
    }

    if (status === 'active') filter.isActive = true;
    if (status === 'inactive') filter.isActive = false;

    if (search && typeof search === 'string' && search.trim()) {
      const escaped = search.trim().replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
      filter.$or = [
        { name: { $regex: escaped, $options: 'i' } },
        { email: { $regex: escaped, $options: 'i' } },
      ];
    }

    const users = await User.find(filter).sort({ createdAt: -1 });
    const tasks = await Task.find().select('assignedTo status');

    const enriched = users.map((u) => {
      const uid = u._id.toString();
      const userTasks = tasks.filter((t) => t.assignedTo?.toString() === uid);
      return {
        ...u.toSafeObject(),
        assignedTaskCount: userTasks.length,
        completedTaskCount: userTasks.filter((t) => t.status === 'Completed').length,
      };
    });

    res.status(200).json({
      success: true,
      count: enriched.length,
      users: enriched,
    });
  } catch (error) {
    next(error);
  }
};

export const getUserDirectory = async (req, res, next) => {
  try {
    const users = await User.find({ isActive: true })
      .select('name email role jobTitle department lastSeen')
      .sort({ name: 1 });

    res.status(200).json({
      success: true,
      users,
    });
  } catch (error) {
    next(error);
  }
};

export const getUserById = async (req, res, next) => {
  try {
    const { id } = req.params;
    if (!mongoose.Types.ObjectId.isValid(id)) {
      return res.status(400).json({ success: false, message: 'Invalid user ID.' });
    }

    if (req.user.role !== 'ADMIN' && req.user._id.toString() !== id) {
      return res.status(403).json({
        success: false,
        message: 'Forbidden: you can only view your own profile.',
      });
    }

    const targetUser = await User.findById(id);
    if (!targetUser) {
      return res.status(404).json({ success: false, message: 'User not found.' });
    }

    const assignedTasks = await Task.find({ assignedTo: targetUser._id })
      .populate('createdBy', 'name email')
      .sort({ dueDate: 1 });

    res.status(200).json({
      success: true,
      user: targetUser.toSafeObject(),
      assignedTasks,
    });
  } catch (error) {
    next(error);
  }
};

export const updateUserRole = async (req, res, next) => {
  try {
    const { id } = req.params;
    const { role } = req.body;

    if (!mongoose.Types.ObjectId.isValid(id)) {
      return res.status(400).json({ success: false, message: 'Invalid user ID.' });
    }

    if (id === req.user._id.toString()) {
      return res.status(400).json({
        success: false,
        message: 'You cannot change your own role.',
      });
    }

    const targetUser = await User.findById(id);
    if (!targetUser) {
      return res.status(404).json({ success: false, message: 'User not found.' });
    }

    targetUser.role = role;
    await targetUser.save();

    logger.info('Admin updated user role', {
      action: 'USER_ROLE_CHANGED',
      adminId: req.user._id.toString(),
      targetUserId: id,
      newRole: role,
      endpoint: req.originalUrl,
    });

    await recordActivity({
      actorId: req.user._id,
      action: 'USER_ROLE_CHANGED',
      description: `${req.user.name} changed ${targetUser.name}'s role to ${role}`,
      targetUserId: targetUser._id,
      notifyUsers: [targetUser._id],
    });

    res.status(200).json({
      success: true,
      message: `User role updated to ${role}.`,
      user: targetUser.toSafeObject(),
    });
  } catch (error) {
    next(error);
  }
};

export const updateUserStatus = async (req, res, next) => {
  try {
    const { id } = req.params;
    const { isActive } = req.body;

    if (!mongoose.Types.ObjectId.isValid(id)) {
      return res.status(400).json({ success: false, message: 'Invalid user ID.' });
    }

    if (id === req.user._id.toString()) {
      return res.status(400).json({
        success: false,
        message: 'You cannot deactivate your own account.',
      });
    }

    const targetUser = await User.findById(id);
    if (!targetUser) {
      return res.status(404).json({ success: false, message: 'User not found.' });
    }

    targetUser.isActive = isActive;
    await targetUser.save();

    if (!isActive) {
      disconnectUserSockets(targetUser._id);
    }

    logger.info('Admin updated user status', {
      action: 'USER_STATUS_CHANGED',
      adminId: req.user._id.toString(),
      targetUserId: id,
      isActive,
      endpoint: req.originalUrl,
    });

    await recordActivity({
      actorId: req.user._id,
      action: 'USER_STATUS_CHANGED',
      description: `${req.user.name} ${isActive ? 'activated' : 'deactivated'} ${targetUser.name}`,
      targetUserId: targetUser._id,
    });

    res.status(200).json({
      success: true,
      message: `User ${isActive ? 'activated' : 'deactivated'} successfully.`,
      user: targetUser.toSafeObject(),
    });
  } catch (error) {
    next(error);
  }
};

export const updateOwnProfile = async (req, res, next) => {
  try {
    const { name, jobTitle, department, notificationPreferences } = req.body;

    const user = await User.findById(req.user._id);
    if (!user) {
      return res.status(404).json({ success: false, message: 'User not found.' });
    }

    if (name !== undefined) user.name = name.trim();
    if (jobTitle !== undefined) user.jobTitle = jobTitle.trim();
    if (department !== undefined) user.department = department.trim();
    if (notificationPreferences !== undefined) {
      user.notificationPreferences = {
        ...user.notificationPreferences?.toObject?.(),
        ...user.notificationPreferences,
        ...notificationPreferences,
      };
    }

    await user.save();

    logger.info('User profile updated', {
      action: 'PROFILE_UPDATED',
      userId: user._id.toString(),
      endpoint: req.originalUrl,
    });

    res.status(200).json({
      success: true,
      message: 'Profile and preferences updated.',
      user: user.toSafeObject(),
    });
  } catch (error) {
    next(error);
  }
};

export const changeOwnPassword = async (req, res, next) => {
  try {
    const { currentPassword, newPassword } = req.body;

    const user = await User.findById(req.user._id).select('+password');
    if (!user) {
      return res.status(404).json({ success: false, message: 'User not found.' });
    }

    const isMatch = await user.comparePassword(currentPassword);
    if (!isMatch) {
      return res.status(400).json({
        success: false,
        message: 'Current password is incorrect.',
      });
    }

    user.password = newPassword;
    await user.save();

    logger.info('User changed password', {
      action: 'PASSWORD_CHANGED',
      userId: user._id.toString(),
      endpoint: req.originalUrl,
    });

    res.status(200).json({
      success: true,
      message: 'Password updated successfully.',
    });
  } catch (error) {
    next(error);
  }
};

