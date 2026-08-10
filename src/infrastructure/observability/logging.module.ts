import { randomUUID } from 'node:crypto';
import { Module } from '@nestjs/common';
import { LoggerModule } from 'nestjs-pino';
import type { IncomingMessage, ServerResponse } from 'node:http';
import { CONFIG, type AppConfig } from '../../config/configuration';

const REQUEST_ID_HEADER = 'x-request-id';

@Module({
  imports: [
    LoggerModule.forRootAsync({
      inject: [CONFIG],
      useFactory: (config: AppConfig) => ({
        pinoHttp: {
          level: config.logLevel,

          ...(config.isProduction ? {} : { transport: { target: 'pino-pretty' } }),

          genReqId: (req: IncomingMessage, res: ServerResponse) => {
            const existing = req.headers[REQUEST_ID_HEADER];
            const id = (Array.isArray(existing) ? existing[0] : existing) ?? randomUUID();
            res.setHeader(REQUEST_ID_HEADER, id);
            return id;
          },

          autoLogging: {
            ignore: (req: IncomingMessage) => req.url?.startsWith('/health') === true,
          },

          redact: {
            paths: [
              'req.headers.authorization',
              'req.headers.cookie',
              'req.headers["x-admin-key"]',
              'DATABASE_URL',
              'ADMIN_API_KEY',
            ],
            censor: '[redacted]',
          },

          customProps: () => ({ service: 'vehicle-data-service' }),
        },
      }),
    }),
  ],

  exports: [LoggerModule],
})
export class LoggingModule {}
