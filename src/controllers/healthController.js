import mongoose from 'mongoose';
import { getDatabaseStatus } from '../config/db.js';

export const getHealthStatus = async (_req, res) => {
  const database = getDatabaseStatus();
  let pingOk = false;

  if (database.connected && mongoose.connection.db) {
    try {
      await mongoose.connection.db.admin().ping();
      pingOk = true;
    } catch (error) {
      database.error = error.message;
      database.connected = false;
    }
  }

  res.status(200).json({
    success: true,
    status: 'ok',
    service: 'PulseWorks AI Backend API',
    environment: process.env.NODE_ENV || 'development',
    timestamp: new Date().toISOString(),
    uptimeSeconds: Math.floor(process.uptime()),
    database: {
      ...database,
      pingOk,
    },
  });
};

