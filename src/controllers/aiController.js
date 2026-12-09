import mongoose from 'mongoose';
import Task from '../models/Task.js';
import logger from '../utils/logger.js';
import {
  answerTaskDocumentQuestion,
  generateTaskSummary,
  getAiConfigStatus,
} from '../utils/aiService.js';
import { canAccessTask } from './taskController.js';

export const getAiStatus = async (_req, res) => {
  const status = getAiConfigStatus();
  res.status(200).json({
    success: true,
    ...status,
  });
};

export const summarizeTask = async (req, res, next) => {
  try {
    const { taskId, description, title, priority, status } = req.body;

    let taskDoc = null;
    let resolvedDescription = (description || '').trim();
    let resolvedTitle = title || '';
    let resolvedPriority = priority || 'Medium';
    let resolvedStatus = status || 'Pending';

    if (taskId) {
      if (!mongoose.Types.ObjectId.isValid(taskId)) {
        return res.status(400).json({ success: false, message: 'Invalid task ID.' });
      }
      taskDoc = await Task.findById(taskId);
      if (!taskDoc) {
        return res.status(404).json({ success: false, message: 'Task not found.' });
      }
      if (!canAccessTask(taskDoc, req.user)) {
        return res.status(403).json({
          success: false,
          message: 'Forbidden: you do not have access to summarize this task.',
        });
      }
      resolvedDescription = resolvedDescription || taskDoc.description;
      resolvedTitle = resolvedTitle || taskDoc.title;
      resolvedPriority = taskDoc.priority;
      resolvedStatus = taskDoc.status;
    }

    if (!resolvedDescription || resolvedDescription.trim().length < 5) {
      return res.status(400).json({
        success: false,
        message: 'Task description cannot be empty (minimum 5 characters required to summarize).',
      });
    }

    const aiResult = await generateTaskSummary({
      title: resolvedTitle,
      description: resolvedDescription,
      priority: resolvedPriority,
      status: resolvedStatus,
    });

    if (taskDoc) {
      taskDoc.aiSummary = aiResult.text;
      taskDoc.aiSummaryUpdatedAt = new Date();
      await taskDoc.save();
    }

    logger.info('AI task summary generated', {
      action: 'AI_SUMMARIZE',
      userId: req.user._id.toString(),
      taskId: taskId || null,
      provider: aiResult.provider,
      endpoint: req.originalUrl,
    });

    res.status(200).json({
      success: true,
      summary: aiResult.text,
      provider: aiResult.provider,
      model: aiResult.model,
      updatedAt: taskDoc?.aiSummaryUpdatedAt || new Date(),
    });
  } catch (error) {
    next(error);
  }
};

export const askDocuments = async (req, res, next) => {
  try {
    const { taskId, question } = req.body;

    if (!mongoose.Types.ObjectId.isValid(taskId)) {
      return res.status(400).json({ success: false, message: 'Invalid task ID.' });
    }

    const task = await Task.findById(taskId).select('+attachments.extractedText');
    if (!task) {
      return res.status(404).json({ success: false, message: 'Task not found.' });
    }

    if (!canAccessTask(task, req.user)) {
      return res.status(403).json({
        success: false,
        message: 'Forbidden: you do not have access to this task.',
      });
    }

    const result = await answerTaskDocumentQuestion({
      task,
      question: question.trim(),
    });

    logger.info('AI document Q&A answered', {
      action: 'AI_ASK_DOCUMENTS',
      userId: req.user._id.toString(),
      taskId,
      provider: result.provider,
      sourcesCount: result.sources.length,
      endpoint: req.originalUrl,
    });

    res.status(200).json({
      success: true,
      ...result,
    });
  } catch (error) {
    next(error);
  }
};

