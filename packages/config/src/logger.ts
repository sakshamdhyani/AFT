import { pino, type Logger, type LoggerOptions } from 'pino';

export type { Logger };

export interface CreateLoggerOptions {
  name: string;
  level?: LoggerOptions['level'];
}

/** JSON logger (pino). Secrets in common header and body fields are redacted. */
export function createLogger({ name, level = 'info' }: CreateLoggerOptions): Logger {
  return pino({
    name,
    level,
    redact: {
      paths: ['req.headers.authorization', 'req.headers.cookie', 'password', '*.password', 'apiKey'],
      censor: '[redacted]',
    },
  });
}
