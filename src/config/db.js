import mongoose from 'mongoose';
import logger from '../utils/logger.js';

const READY_STATES = {
  0: 'disconnected',
  1: 'connected',
  2: 'connecting',
  3: 'disconnecting',
};

let lastConnectionError = null;

export const isAtlasUriConfigured = (uri) => {
  if (!uri) return false;
  return !uri.includes('<username>') && !uri.includes('<password>') && !uri.includes('<cluster-url>');
};

export const connectDB = async () => {
  const uri = process.env.MONGODB_URI;

  if (!isAtlasUriConfigured(uri)) {
    lastConnectionError = 'MONGODB_URI is still using placeholder values in backend/.env';
    logger.warn(lastConnectionError);
    return false;
  }

  try {
    mongoose.connection.on('connected', () => {
      lastConnectionError = null;
      logger.info(`MongoDB Atlas connected: ${mongoose.connection.host}`);
    });

    mongoose.connection.on('error', (err) => {
      lastConnectionError = err.message;
      logger.error(`MongoDB Atlas connection error: ${err.message}`);
    });

    mongoose.connection.on('disconnected', () => {
      logger.warn('MongoDB Atlas disconnected');
    });

    await mongoose.connect(uri, {
      serverSelectionTimeoutMS: 8000,
    });

    return true;
  } catch (error) {
    lastConnectionError = error.message;
    logger.error(`Failed to connect to MongoDB Atlas: ${error.message}`);
    return false;
  }
};

export const getDatabaseStatus = () => {
  const stateCode = mongoose.connection.readyState;
  return {
    configured: isAtlasUriConfigured(process.env.MONGODB_URI),
    connected: stateCode === 1,
    state: READY_STATES[stateCode] || 'unknown',
    host: mongoose.connection.host || null,
    name: mongoose.connection.name || null,
    error: lastConnectionError,
  };
};

