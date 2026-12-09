import ActivityLog from '../models/ActivityLog.js';
import Notification from '../models/Notification.js';
import { emitActivityUpdate, emitToUser } from '../sockets/socketHandler.js';

export const recordActivity = async ({
  actorId,
  action,
  description,
  taskId = null,
  targetUserId = null,
  notifyUsers = [],
}) => {
  const activity = await ActivityLog.create({
    actor: actorId,
    action,
    description,
    task: taskId,
    targetUser: targetUserId,
  });

  const populatedActivity = await ActivityLog.findById(activity._id)
    .populate('actor', 'name email role')
    .populate('task', 'title status priority')
    .populate('targetUser', 'name email');

  emitActivityUpdate(populatedActivity, [actorId, targetUserId, ...notifyUsers]);
  return populatedActivity;
};

export const createAndEmitNotification = async ({
  recipientId,
  actorId,
  type,
  title,
  message,
  taskId = null,
  socketEvent = null,
  socketPayload = null,
}) => {
  if (!recipientId || recipientId.toString() === actorId?.toString()) {
    return null;
  }

  const notification = await Notification.create({
    recipient: recipientId,
    actor: actorId,
    type,
    title,
    message,
    task: taskId,
  });

  const populated = await Notification.findById(notification._id)
    .populate('actor', 'name email role')
    .populate('task', 'title status priority');

  emitToUser(recipientId, 'newNotification', populated);
  if (socketEvent && socketPayload) {
    emitToUser(recipientId, socketEvent, socketPayload);
  }

  return populated;
};

