import winston from 'winston';
import { env } from './config/env';

const isProduction = env.NODE_ENV === 'production';

export const logger = winston.createLogger({
  level: env.LOG_LEVEL,
  silent: env.NODE_ENV === 'test',
  format: isProduction
    ? winston.format.combine(winston.format.timestamp(), winston.format.json())
    : winston.format.combine(
        winston.format.colorize(),
        winston.format.timestamp({ format: 'HH:mm:ss' }),
        winston.format.printf((info) => {
          return `${String(info.timestamp)} ${info.level} ${String(info.message)}`;
        }),
      ),
  transports: [new winston.transports.Console()],
});
