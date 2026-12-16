import { createApp } from './app';
import { env } from './config/env';
import { logger } from './logger';

const app = createApp();

const server = app.listen(env.PORT, () => {
  logger.info(`API à l'écoute sur le port ${env.PORT}`);
});

server.on('error', (error: NodeJS.ErrnoException) => {
  if (error.code === 'EADDRINUSE') {
    logger.error(`Le port ${env.PORT} est déjà utilisé`);
  } else {
    logger.error(error.message);
  }
  process.exit(1);
});
