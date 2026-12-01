import pino from 'pino';
import type { AppConfig } from '../config/env.js';

export function createLogger(config: AppConfig) {
  return pino({
    level: config.LOG_LEVEL,
    redact: {
      paths: [
        'req.headers.authorization',
        'headers.authorization',
        '*.token',
        '*.API_TOKEN',
        '*.TIKTOK_EULER_API_KEY',
        'apiToken',
      ],
      censor: '[REDACTED]',
    },
    base: { service: 'liveplay-backend', environment: config.NODE_ENV },
  });
}
