// M1 — process entry point.
import config from './core/config.js';
import logger from './core/logger.js';
import { pool } from './core/db.js';
import { createApp } from './app.js';
import { startScheduler, stopScheduler } from './modules/notify/campaigns.js';
import { startPhotoCleanupJob } from './modules/voting/jobs.js';

const app = createApp();
const server = app.listen(config.port, () => {
  logger.info(`DUCSU eVote listening on http://localhost:${config.port}`, { env: config.env });
  if (config.devUserHeader) logger.warn('x-dev-user header is ENABLED (development only)');
  startScheduler(); // FR-17 bulk emails (voting open, reminder, results)
  startPhotoCleanupJob(); // FR-19 daily photo purge after dispute period
});

function shutdown(signal) {
  logger.info(`${signal} received, shutting down`);
  stopScheduler();
  server.close(() => pool.end().finally(() => process.exit(0)));
  setTimeout(() => process.exit(1), 10_000).unref();
}
process.on('SIGTERM', () => shutdown('SIGTERM'));
process.on('SIGINT', () => shutdown('SIGINT'));
