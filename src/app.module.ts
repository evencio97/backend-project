import { Module } from '@nestjs/common';
import { AppConfigModule } from './config/config.module';
import { LoggingModule } from './infrastructure/observability/logging.module';
import { SyncModule } from './application/sync/sync.module';
import { ObservabilityModule } from './infrastructure/observability/observability.module';
import { PersistenceModule } from './infrastructure/persistence/persistence.module';
import { VpicModule } from './infrastructure/vpic/vpic.module';
import { AdminModule } from './presentation/admin/admin.module';
import { GraphqlModule } from './presentation/graphql/graphql.module';
import { HealthController } from './presentation/health/health.controller';

@Module({
  imports: [
    AppConfigModule,
    LoggingModule,
    ObservabilityModule,
    PersistenceModule,
    VpicModule,
    SyncModule,
    GraphqlModule,
    AdminModule,
  ],
  controllers: [HealthController],
})
export class AppModule {}
