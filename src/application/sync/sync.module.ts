import { Module } from '@nestjs/common';
import { ScheduleModule } from '@nestjs/schedule';
import { CONFIG, type AppConfig } from '../../config/configuration';
import { AdvisoryLockService } from '../../infrastructure/persistence/advisory-lock.service';
import { VpicModule } from '../../infrastructure/vpic/vpic.module';
import { ConcurrencyGovernor } from './concurrency-governor.service';
import { PriorityPool } from './priority-pool';
import { SyncScheduler } from './sync.scheduler';
import { SyncUseCase } from './sync.use-case';
import { TypesFreshnessService } from './types-freshness.service';

@Module({
  imports: [ScheduleModule.forRoot(), VpicModule],
  providers: [
    AdvisoryLockService,
    {
      provide: PriorityPool,
      inject: [CONFIG],
      useFactory: (config: AppConfig) => new PriorityPool(config.sync.concurrency),
    },
    ConcurrencyGovernor,
    TypesFreshnessService,
    SyncUseCase,
    SyncScheduler,
  ],
  exports: [TypesFreshnessService, SyncUseCase, SyncScheduler, PriorityPool, ConcurrencyGovernor],
})
export class SyncModule {}
