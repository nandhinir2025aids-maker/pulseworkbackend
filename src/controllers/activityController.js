import ActivityLog from '../models/ActivityLog.js';
import Task from '../models/Task.js';

export const getActivities = async (req, res, next) => {
  try {
    let filter = {};

    if (req.user.role !== 'ADMIN') {
      const authorizedTasks = await Task.find({
        $or: [{ createdBy: req.user._id }, { assignedTo: req.user._id }],
      }).select('_id');
      const taskIds = authorizedTasks.map((t) => t._id);

      filter = {
        $or: [
          { actor: req.user._id },
          { targetUser: req.user._id },
          { task: { $in: taskIds } },
        ],
      };
    }

    const activities = await ActivityLog.find(filter)
      .populate('actor', 'name email role')
      .populate('task', 'title status priority')
      .populate('targetUser', 'name email')
      .sort({ createdAt: -1 })
      .limit(20);

    res.status(200).json({
      success: true,
      activities,
    });
  } catch (error) {
    next(error);
  }
};

