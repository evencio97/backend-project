import { Global, Module } from '@nestjs/common';
import { MAKE_REPOSITORY } from '../../domain/ports/make-repository.port';
import { SYNC_RUN_REPOSITORY } from '../../domain/ports/sync-run-repository.port';
import { MakeRepository } from './make.repository';
import { PrismaService } from './prisma.service';
import { SyncRunRepository } from './sync-run.repository';

@Global()
@Module({
  providers: [
    PrismaService,
    { provide: MAKE_REPOSITORY, useClass: MakeRepository },
    { provide: SYNC_RUN_REPOSITORY, useClass: SyncRunRepository },
  ],
  exports: [PrismaService, MAKE_REPOSITORY, SYNC_RUN_REPOSITORY],
})
export class PersistenceModule {}
