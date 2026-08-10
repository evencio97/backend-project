import { createServer, type Server } from 'node:http';
import { Inject, Injectable, type OnApplicationShutdown, type OnModuleInit } from '@nestjs/common';
import { PinoLogger } from 'nestjs-pino';
import { CONFIG, type AppConfig } from '../../config/configuration';
import { MetricsService } from './metrics.service';

@Injectable()
export class MetricsServer implements OnModuleInit, OnApplicationShutdown {
  private server: Server | null = null;

  constructor(
    @Inject(CONFIG) private readonly config: AppConfig,
    private readonly metrics: MetricsService,
    private readonly logger: PinoLogger,
  ) {
    this.logger.setContext(MetricsServer.name);
  }

  onModuleInit(): void {
    if (!this.config.metrics.enabled) {
      this.logger.info({ event: 'metrics_disabled' }, 'metrics endpoint disabled');
      return;
    }

    this.server = createServer((req, res) => {
      if (req.url !== '/metrics') {
        res.writeHead(404).end();
        return;
      }

      this.metrics
        .metrics()
        .then((body) => {
          res.writeHead(200, { 'content-type': this.metrics.contentType }).end(body);
        })
        .catch((error: unknown) => {
          this.logger.error({ event: 'metrics_scrape_failed', error }, 'metrics scrape failed');
          res.writeHead(500).end();
        });
    });

    this.server.listen(this.config.metrics.port, () => {
      this.logger.info(
        { event: 'metrics_listening', port: this.config.metrics.port },
        'metrics endpoint listening',
      );
    });
  }

  get boundPort(): number | null {
    const address = this.server?.address();
    return address !== null && typeof address === 'object' ? address.port : null;
  }

  onApplicationShutdown(): Promise<void> {
    const server = this.server;
    if (server === null) {
      return Promise.resolve();
    }

    return new Promise((resolve) => server.close(() => resolve()));
  }
}
