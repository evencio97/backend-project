import { Inject, Injectable, type OnApplicationBootstrap } from '@nestjs/common';
import { SchedulerRegistry } from '@nestjs/schedule';
import { CronJob } from 'cron';
import { PinoLogger } from 'nestjs-pino';
import { CONFIG, type AppConfig } from '../../config/configuration';
import {
  SYNC_RUN_REPOSITORY,
  type SyncRunRepositoryPort,
} from '../../domain/ports/sync-run-repository.port';
import { AdvisoryLockService } from '../../infrastructure/persistence/advisory-lock.service';
import { SyncUseCase, type SyncRequest } from './sync.use-case';

@Injectable()
export class SyncScheduler implements OnApplicationBootstrap {
  private running = false;

  constructor(
    @Inject(CONFIG) private readonly config: AppConfig,
    @Inject(SYNC_RUN_REPOSITORY) private readonly runs: SyncRunRepositoryPort,
    private readonly syncUseCase: SyncUseCase,
    private readonly lock: AdvisoryLockService,
    private readonly scheduler: SchedulerRegistry,
    private readonly logger: PinoLogger,
  ) {
    this.logger.setContext(SyncScheduler.name);
  }

  onApplicationBootstrap(): void {
    void this.runs
      .markInterruptedAsFailed(new Date())
      .then((count) => {
        if (count > 0) {
          this.logger.warn({ event: 'sync_runs_reaped', count }, 'marked interrupted runs failed');
        }
      })
      .catch((error: unknown) => {
        this.logger.error({ event: 'sync_reap_failed', error }, 'failed to reap interrupted runs');
      });

    this.registerCron();

    void this.runStartupSync();
  }

  private registerCron(): void {
    const expression = this.config.sync.sweepCron.trim();
    if (expression === '') {
      this.logger.info({ event: 'sweep_cron_disabled' }, 'scheduled sweep disabled');
      return;
    }

    const job = new CronJob(expression, () => {
      void this.trigger({ trigger: 'CRON', scope: 'FULL' });
    });

    this.scheduler.addCronJob('vehicle-types-sweep', job);
    job.start();

    this.logger.info({ event: 'sweep_cron_registered', expression }, 'scheduled sweep registered');
  }

  private async runStartupSync(): Promise<void> {
    if (!this.config.sync.onStartup) {
      this.logger.info({ event: 'startup_sync_disabled' }, 'startup sync disabled');
      return;
    }

    const scope = this.config.sync.sweepOnStartup ? 'FULL' : 'ROSTER';
    await this.trigger({ trigger: 'STARTUP', scope });
  }

  async trigger(request: SyncRequest): Promise<void> {
    if (this.running) {
      this.logger.info(
        { event: 'sync_skipped_local', trigger: request.trigger },
        'a sync is already running in this process',
      );
      return;
    }

    this.running = true;
    try {
      await this.lock.withLock(async () => {
        await this.syncUseCase.execute(request);
      });
    } catch (error) {
      this.logger.error(
        { event: 'sync_trigger_failed', trigger: request.trigger, error },
        'scheduled sync failed',
      );
    } finally {
      this.running = false;
    }
  }
}
