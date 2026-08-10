import { Global, Module } from '@nestjs/common';
import { CompletenessProvider } from './completeness.provider';
import { MetricsServer } from './metrics.server';
import { MetricsService } from './metrics.service';
import { ShutdownLogger } from './shutdown.logger';

@Global()
@Module({
  providers: [MetricsService, MetricsServer, ShutdownLogger, CompletenessProvider],
  exports: [MetricsService],
})
export class ObservabilityModule {}
