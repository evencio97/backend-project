import { Inject, Injectable, type OnModuleInit } from '@nestjs/common';
import { CONFIG, type AppConfig } from '../../config/configuration';
import { stalenessCutoff } from '../../domain/freshness/freshness';
import { MAKE_REPOSITORY, type MakeRepositoryPort } from '../../domain/ports/make-repository.port';
import { MetricsService } from './metrics.service';

@Injectable()
export class CompletenessProvider implements OnModuleInit {
  constructor(
    @Inject(CONFIG) private readonly config: AppConfig,
    @Inject(MAKE_REPOSITORY) private readonly repository: MakeRepositoryPort,
    private readonly metrics: MetricsService,
  ) {}

  onModuleInit(): void {
    this.metrics.setCompletenessProvider(() =>
      this.repository.dataCompleteness(stalenessCutoff(new Date(), this.config.sync.typesTtlMs)),
    );
  }
}
