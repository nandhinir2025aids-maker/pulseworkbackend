import mongoose from 'mongoose';
import Task from '../models/Task.js';
import User from '../models/User.js';
import logger from '../utils/logger.js';
import {
  deleteFromCloudinary,
  uploadBufferToCloudinary,
} from '../config/cloudinary.js';
import { extractPdfText } from '../utils/pdfExtractor.js';
import {
  createAndEmitNotification,
  recordActivity,
} from '../utils/workspaceEvents.js';

const PRIORITY_WEIGHT = { High: 3, Medium: 2, Low: 1 };

const escapeRegex = (str) => str.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

export const canAccessTask = (task, user) => {
  if (!task || !user) return false;
  if (user.role === 'ADMIN') return true;
  const userId = user._id.toString();
  const creatorId = (task.createdBy?._id || task.createdBy)?.toString();
  const assigneeId = (task.assignedTo?._id || task.assignedTo)?.toString();
  return creatorId === userId || assigneeId === userId;
};

const getScopeFilter = (user) => {
  if (user.role === 'ADMIN') return {};
  return {
    $or: [{ createdBy: user._id }, { assignedTo: user._id }],
  };
};

const populateTaskQuery = (query) =>
  query
    .populate('assignedTo', 'name email role isActive')
    .populate('createdBy', 'name email role')
    .populate('attachments.uploadedBy', 'name email');

export const getTasks = async (req, res, next) => {
  try {
    const {
      status,
      priority,
      search,
      assignedTo,
      sortBy = 'updatedAt',
      sortOrder = 'desc',
    } = req.query;

    const filter = { ...getScopeFilter(req.user) };

    if (status && ['Pending', 'In Progress', 'Completed'].includes(status)) {
      filter.status = status;
    }

    if (priority && ['Low', 'Medium', 'High'].includes(priority)) {
      filter.priority = priority;
    }

    if (assignedTo && mongoose.Types.ObjectId.isValid(assignedTo)) {
      if (req.user.role === 'ADMIN' || assignedTo === req.user._id.toString()) {
        filter.assignedTo = assignedTo;
      }
    }

    if (search && typeof search === 'string' && search.trim()) {
      filter.title = { $regex: escapeRegex(search.trim()), $options: 'i' };
    }

    const dir = sortOrder === 'asc' ? 1 : -1;
    let sortObj = { updatedAt: -1 };
    if (sortBy === 'dueDate') sortObj = { dueDate: dir };
    else if (sortBy === 'createdAt') sortObj = { createdAt: dir };
    else if (sortBy === 'updatedAt') sortObj = { updatedAt: dir };

    let tasks = await populateTaskQuery(Task.find(filter).sort(sortObj));

    if (sortBy === 'priority') {
      tasks = tasks.sort((a, b) => {
        const diff = (PRIORITY_WEIGHT[a.priority] || 0) - (PRIORITY_WEIGHT[b.priority] || 0);
        return dir === 1 ? diff : -diff;
      });
    }

    res.status(200).json({
      success: true,
      count: tasks.length,
      tasks,
    });
  } catch (error) {
    next(error);
  }
};

export const getDashboardStats = async (req, res, next) => {
  try {
    const scopeFilter = getScopeFilter(req.user);

    const tasks = await Task.find(scopeFilter)
      .populate('assignedTo', 'name email role')
      .populate('createdBy', 'name email role')
      .sort({ updatedAt: -1 });

    const total = tasks.length;
    const pending = tasks.filter((t) => t.status === 'Pending').length;
    const inProgress = tasks.filter((t) => t.status === 'In Progress').length;
    const completed = tasks.filter((t) => t.status === 'Completed').length;

    const byPriority = [
      { name: 'Low', count: tasks.filter((t) => t.priority === 'Low').length },
      { name: 'Medium', count: tasks.filter((t) => t.priority === 'Medium').length },
      { name: 'High', count: tasks.filter((t) => t.priority === 'High').length },
    ];

    const byStatus = [
      { name: 'Pending', count: pending },
      { name: 'In Progress', count: inProgress },
      { name: 'Completed', count: completed },
    ];

    let userStats = [];
    if (req.user.role === 'ADMIN') {
      const users = await User.find({ isActive: true }).select('name email role');
      userStats = users.map((u) => {
        const uid = u._id.toString();
        const assigned = tasks.filter((t) => t.assignedTo?._id?.toString() === uid);
        return {
          userId: uid,
          name: u.name,
          email: u.email,
          role: u.role,
          assignedCount: assigned.length,
          completedCount: assigned.filter((t) => t.status === 'Completed').length,
          pendingCount: assigned.filter((t) => t.status === 'Pending').length,
          inProgressCount: assigned.filter((t) => t.status === 'In Progress').length,
        };
      });
    } else {
      const uid = req.user._id.toString();
      const assigned = tasks.filter((t) => t.assignedTo?._id?.toString() === uid);
      userStats = [
        {
          userId: uid,
          name: req.user.name,
          email: req.user.email,
          role: req.user.role,
          assignedCount: assigned.length,
          completedCount: assigned.filter((t) => t.status === 'Completed').length,
          pendingCount: assigned.filter((t) => t.status === 'Pending').length,
          inProgressCount: assigned.filter((t) => t.status === 'In Progress').length,
        },
      ];
    }

    res.status(200).json({
      success: true,
      stats: { total, pending, inProgress, completed },
      byPriority,
      byStatus,
      userStats,
      recentTasks: tasks.slice(0, 6),
    });
  } catch (error) {
    next(error);
  }
};

export const getTaskById = async (req, res, next) => {
  try {
    const { id } = req.params;
    if (!mongoose.Types.ObjectId.isValid(id)) {
      return res.status(400).json({ success: false, message: 'Invalid task ID.' });
    }

    const task = await populateTaskQuery(Task.findById(id));
    if (!task) {
      return res.status(404).json({ success: false, message: 'Task not found.' });
    }

    if (!canAccessTask(task, req.user)) {
      return res.status(403).json({
        success: false,
        message: 'Forbidden: you do not have permission to view this task.',
      });
    }

    res.status(200).json({ success: true, task });
  } catch (error) {
    next(error);
  }
};

export const createTask = async (req, res, next) => {
  try {
    const { title, description, priority, status, dueDate, assignedTo } = req.body;

    let resolvedAssignee = null;
    if (assignedTo) {
      if (!mongoose.Types.ObjectId.isValid(assignedTo)) {
        return res.status(400).json({ success: false, message: 'Invalid assigned user ID.' });
      }
      if (req.user.role !== 'ADMIN' && assignedTo !== req.user._id.toString()) {
        return res.status(403).json({
          success: false,
          message: 'Only admins can assign tasks to other workspace members.',
        });
      }
      const targetUser = await User.findById(assignedTo);
      if (!targetUser || !targetUser.isActive) {
        return res.status(404).json({
          success: false,
          message: 'Assigned user not found or inactive.',
        });
      }
      resolvedAssignee = targetUser._id;
    } else if (req.user.role !== 'ADMIN') {
      // Members default self-created tasks to themselves so they remain in their authorized scope
      resolvedAssignee = req.user._id;
    }

    const task = await Task.create({
      title: title.trim(),
      description: (description || '').trim(),
      priority: priority || 'Medium',
      status: status || 'Pending',
      dueDate: new Date(dueDate),
      assignedTo: resolvedAssignee,
      createdBy: req.user._id,
    });

    const populated = await populateTaskQuery(Task.findById(task._id));

    logger.info('Task created', {
      action: 'TASK_CREATED',
      userId: req.user._id.toString(),
      taskId: task._id.toString(),
      assignedTo: resolvedAssignee?.toString() || null,
      endpoint: req.originalUrl,
    });

    await recordActivity({
      actorId: req.user._id,
      action: 'TASK_CREATED',
      description: `${req.user.name} created task "${populated.title}"`,
      taskId: populated._id,
      targetUserId: resolvedAssignee,
      notifyUsers: resolvedAssignee ? [resolvedAssignee] : [],
    });

    if (resolvedAssignee && resolvedAssignee.toString() !== req.user._id.toString()) {
      await createAndEmitNotification({
        recipientId: resolvedAssignee,
        actorId: req.user._id,
        type: 'TASK_ASSIGNED',
        title: 'New task assigned',
        message: `${req.user.name} assigned you "${populated.title}"`,
        taskId: populated._id,
        socketEvent: 'taskAssigned',
        socketPayload: populated,
      });
    }

    res.status(201).json({
      success: true,
      message: 'Task created successfully.',
      task: populated,
    });
  } catch (error) {
    next(error);
  }
};

export const updateTask = async (req, res, next) => {
  try {
    const { id } = req.params;
    if (!mongoose.Types.ObjectId.isValid(id)) {
      return res.status(400).json({ success: false, message: 'Invalid task ID.' });
    }

    const task = await Task.findById(id);
    if (!task) {
      return res.status(404).json({ success: false, message: 'Task not found.' });
    }

    if (!canAccessTask(task, req.user)) {
      return res.status(403).json({
        success: false,
        message: 'Forbidden: you do not have permission to update this task.',
      });
    }

    const previousAssignee = task.assignedTo?.toString() || null;
    const { title, description, priority, status, dueDate, assignedTo } = req.body;

    if (assignedTo !== undefined) {
      const normalizedNew = assignedTo || null;
      if (normalizedNew !== previousAssignee) {
        if (req.user.role !== 'ADMIN') {
          return res.status(403).json({
            success: false,
            message: 'Only admins can assign or reassign tasks.',
          });
        }
        if (normalizedNew) {
          if (!mongoose.Types.ObjectId.isValid(normalizedNew)) {
            return res.status(400).json({ success: false, message: 'Invalid assigned user ID.' });
          }
          const targetUser = await User.findById(normalizedNew);
          if (!targetUser || !targetUser.isActive) {
            return res.status(404).json({
              success: false,
              message: 'Assigned user not found or inactive.',
            });
          }
          task.assignedTo = targetUser._id;
        } else {
          task.assignedTo = null;
        }
      }
    }

    if (title !== undefined) task.title = title.trim();
    if (description !== undefined) task.description = description.trim();
    if (priority !== undefined) task.priority = priority;
    if (status !== undefined) task.status = status;
    if (dueDate !== undefined) task.dueDate = new Date(dueDate);

    await task.save();
    const populated = await populateTaskQuery(Task.findById(task._id));

    const newAssignee = task.assignedTo?.toString() || null;
    const assigneeChanged = newAssignee && newAssignee !== previousAssignee;

    logger.info('Task updated', {
      action: assigneeChanged ? 'TASK_ASSIGNED' : 'TASK_UPDATED',
      userId: req.user._id.toString(),
      taskId: task._id.toString(),
      assignedTo: newAssignee,
      endpoint: req.originalUrl,
    });

    await recordActivity({
      actorId: req.user._id,
      action: assigneeChanged ? 'TASK_ASSIGNED' : 'TASK_UPDATED',
      description: assigneeChanged
        ? `${req.user.name} assigned "${populated.title}" to ${populated.assignedTo?.name}`
        : `${req.user.name} updated "${populated.title}" (${populated.status})`,
      taskId: populated._id,
      targetUserId: task.assignedTo,
      notifyUsers: [task.createdBy, task.assignedTo],
    });

    if (assigneeChanged) {
      await createAndEmitNotification({
        recipientId: newAssignee,
        actorId: req.user._id,
        type: 'TASK_ASSIGNED',
        title: 'Task assigned to you',
        message: `${req.user.name} assigned you "${populated.title}"`,
        taskId: populated._id,
        socketEvent: 'taskAssigned',
        socketPayload: populated,
      });
    } else {
      const recipients = [task.createdBy?.toString(), newAssignee].filter(
        (uid) => uid && uid !== req.user._id.toString()
      );
      const uniqueRecipients = [...new Set(recipients)];
      await Promise.all(
        uniqueRecipients.map((recipientId) =>
          createAndEmitNotification({
            recipientId,
            actorId: req.user._id,
            type: 'TASK_UPDATED',
            title: 'Task updated',
            message: `${req.user.name} updated "${populated.title}" (${populated.status})`,
            taskId: populated._id,
            socketEvent: 'taskUpdated',
            socketPayload: populated,
          })
        )
      );
    }

    res.status(200).json({
      success: true,
      message: 'Task updated successfully.',
      task: populated,
    });
  } catch (error) {
    next(error);
  }
};

export const deleteTask = async (req, res, next) => {
  try {
    if (req.user.role !== 'ADMIN') {
      return res.status(403).json({
        success: false,
        message: 'Forbidden: only admins can delete tasks.',
      });
    }

    const { id } = req.params;
    if (!mongoose.Types.ObjectId.isValid(id)) {
      return res.status(400).json({ success: false, message: 'Invalid task ID.' });
    }

    const task = await Task.findById(id);
    if (!task) {
      return res.status(404).json({ success: false, message: 'Task not found.' });
    }

    // Best-effort cleanup of Cloudinary files
    for (const att of task.attachments || []) {
      await deleteFromCloudinary(att.publicId, att.resourceType).catch(() => {});
    }

    const deletedTitle = task.title;
    const assigneeId = task.assignedTo;

    await task.deleteOne();

    logger.info('Task deleted', {
      action: 'TASK_DELETED',
      userId: req.user._id.toString(),
      taskId: id,
      endpoint: req.originalUrl,
    });

    await recordActivity({
      actorId: req.user._id,
      action: 'TASK_DELETED',
      description: `${req.user.name} deleted task "${deletedTitle}"`,
      targetUserId: assigneeId,
      notifyUsers: assigneeId ? [assigneeId] : [],
    });

    res.status(200).json({
      success: true,
      message: 'Task deleted successfully.',
    });
  } catch (error) {
    next(error);
  }
};

export const uploadTaskAttachment = async (req, res, next) => {
  try {
    const { id } = req.params;
    if (!mongoose.Types.ObjectId.isValid(id)) {
      return res.status(400).json({ success: false, message: 'Invalid task ID.' });
    }

    const task = await Task.findById(id);
    if (!task) {
      return res.status(404).json({ success: false, message: 'Task not found.' });
    }

    if (!canAccessTask(task, req.user)) {
      return res.status(403).json({
        success: false,
        message: 'Forbidden: you do not have permission to upload attachments to this task.',
      });
    }

    if (!req.file) {
      return res.status(400).json({
        success: false,
        message: 'Please attach a PNG, JPG, JPEG, or PDF file (max 5 MB).',
      });
    }

    let extractedText = '';
    let pageCount = 0;
    if (req.file.mimetype === 'application/pdf') {
      const pdfInfo = await extractPdfText(req.file.buffer);
      extractedText = pdfInfo.text;
      pageCount = pdfInfo.pageCount;
    }

    const cloudResult = await uploadBufferToCloudinary(req.file.buffer, {
      originalname: req.file.originalname,
      mimeType: req.file.mimetype,
    });

    task.attachments.push({
      filename: req.file.originalname,
      url: cloudResult.url,
      publicId: cloudResult.publicId,
      resourceType: cloudResult.resourceType,
      mimeType: req.file.mimetype,
      size: req.file.size,
      uploadedBy: req.user._id,
      extractedText,
      pageCount,
    });

    await task.save();
    const populated = await populateTaskQuery(Task.findById(task._id));

    logger.info('Task attachment uploaded', {
      action: 'ATTACHMENT_ADDED',
      userId: req.user._id.toString(),
      taskId: task._id.toString(),
      filename: req.file.originalname,
      endpoint: req.originalUrl,
    });

    await recordActivity({
      actorId: req.user._id,
      action: 'ATTACHMENT_ADDED',
      description: `${req.user.name} attached "${req.file.originalname}" to "${task.title}"`,
      taskId: task._id,
      notifyUsers: [task.createdBy, task.assignedTo],
    });

    res.status(201).json({
      success: true,
      message: 'Attachment uploaded successfully.',
      task: populated,
    });
  } catch (error) {
    next(error);
  }
};

export const getTaskAttachment = async (req, res, next) => {
  try {
    const { id, attachmentId } = req.params;
    if (!mongoose.Types.ObjectId.isValid(id) || !mongoose.Types.ObjectId.isValid(attachmentId)) {
      return res.status(400).json({ success: false, message: 'Invalid ID.' });
    }

    const task = await Task.findById(id);
    if (!task) {
      return res.status(404).json({ success: false, message: 'Task not found.' });
    }

    if (!canAccessTask(task, req.user)) {
      return res.status(403).json({
        success: false,
        message: 'Forbidden: you do not have access to this attachment.',
      });
    }

    const attachment = task.attachments.id(attachmentId);
    if (!attachment) {
      return res.status(404).json({ success: false, message: 'Attachment not found.' });
    }

    res.status(200).json({
      success: true,
      attachment,
    });
  } catch (error) {
    next(error);
  }
};

export const deleteTaskAttachment = async (req, res, next) => {
  try {
    const { id, attachmentId } = req.params;
    if (!mongoose.Types.ObjectId.isValid(id) || !mongoose.Types.ObjectId.isValid(attachmentId)) {
      return res.status(400).json({ success: false, message: 'Invalid ID.' });
    }

    const task = await Task.findById(id);
    if (!task) {
      return res.status(404).json({ success: false, message: 'Task not found.' });
    }

    if (!canAccessTask(task, req.user)) {
      return res.status(403).json({
        success: false,
        message: 'Forbidden: you do not have permission to remove attachments from this task.',
      });
    }

    const attachment = task.attachments.id(attachmentId);
    if (!attachment) {
      return res.status(404).json({ success: false, message: 'Attachment not found.' });
    }

    const removedName = attachment.filename;
    await deleteFromCloudinary(attachment.publicId, attachment.resourceType).catch(() => {});
    attachment.deleteOne();
    await task.save();

    const populated = await populateTaskQuery(Task.findById(task._id));

    logger.info('Task attachment removed', {
      action: 'ATTACHMENT_REMOVED',
      userId: req.user._id.toString(),
      taskId: task._id.toString(),
      filename: removedName,
      endpoint: req.originalUrl,
    });

    await recordActivity({
      actorId: req.user._id,
      action: 'ATTACHMENT_REMOVED',
      description: `${req.user.name} removed "${removedName}" from "${task.title}"`,
      taskId: task._id,
      notifyUsers: [task.createdBy, task.assignedTo],
    });

    res.status(200).json({
      success: true,
      message: 'Attachment removed successfully.',
      task: populated,
    });
  } catch (error) {
    next(error);
  }
};

