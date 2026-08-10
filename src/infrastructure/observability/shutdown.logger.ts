import { Injectable, type OnApplicationShutdown } from '@nestjs/common';
import { PinoLogger } from 'nestjs-pino';

@Injectable()
export class ShutdownLogger implements OnApplicationShutdown {
  constructor(private readonly logger: PinoLogger) {
    this.logger.setContext(ShutdownLogger.name);
  }

  onApplicationShutdown(signal?: string): void {
    this.logger.info({ event: 'shutdown', signal: signal ?? 'programmatic' }, 'shutting down');
  }
}
