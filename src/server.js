import 'dotenv/config';
import http from 'http';
import app from './app.js';
import { connectDB } from './config/db.js';
import { initSocketServer } from './sockets/socketHandler.js';
import logger from './utils/logger.js';

const PORT = process.env.PORT || 5000;

const startServer = async () => {
  await connectDB();

  const httpServer = http.createServer(app);
  initSocketServer(httpServer);

  httpServer.listen(PORT, () => {
    logger.info(
      `PulseWorks AI backend + Socket.IO running in ${
        process.env.NODE_ENV || 'development'
      } mode on http://localhost:${PORT}`
    );
  });
};

startServer();
