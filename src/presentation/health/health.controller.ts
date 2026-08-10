import { Controller, Get, Inject, Res } from '@nestjs/common';
import type { Response } from 'express';
import { CONFIG, type AppConfig } from '../../config/configuration';
import { MAKE_REPOSITORY, type MakeRepositoryPort } from '../../domain/ports/make-repository.port';
import { stalenessCutoff } from '../../domain/freshness/freshness';
import { PrismaService } from '../../infrastructure/persistence/prisma.service';

interface ReadinessChecks {
  database: boolean;
  rosterPresent: boolean;
}

@Controller('health')
export class HealthController {
  constructor(
    @Inject(CONFIG) private readonly config: AppConfig,
    @Inject(MAKE_REPOSITORY) private readonly repository: MakeRepositoryPort,
    private readonly prisma: PrismaService,
  ) {}

  @Get('live')
  live() {
    return { status: 'ok', uptimeSeconds: Math.round(process.uptime()) };
  }

  @Get('ready')
  async ready(@Res() response: Response): Promise<void> {
    const checks: ReadinessChecks = { database: false, rosterPresent: false };
    const cutoff = stalenessCutoff(new Date(), this.config.sync.typesTtlMs);

    try {
      await this.prisma.healthCheck();
      checks.database = true;

      const { total, fresh } = await this.repository.dataCompleteness(cutoff);
      checks.rosterPresent = total > 0;

      const ready = checks.database && checks.rosterPresent;
      response.status(ready ? 200 : 503).json({
        status: ready ? 'ready' : 'not_ready',
        checks,
        makes: total,

        typesFresh: fresh,
      });
    } catch {
      response.status(503).json({ status: 'not_ready', checks });
    }
  }
}
