import { Injectable } from '@nestjs/common';
import type { Prisma } from '@prisma/client';
import { PersistenceError } from '../../domain/errors/domain-error';
import type {
  CloseSyncRunInput,
  OpenSyncRunInput,
  SyncRunRecord,
  SyncRunRepositoryPort,
} from '../../domain/ports/sync-run-repository.port';
import { PrismaService } from './prisma.service';

@Injectable()
export class SyncRunRepository implements SyncRunRepositoryPort {
  constructor(private readonly prisma: PrismaService) {}

  async open(input: OpenSyncRunInput): Promise<string> {
    try {
      const run = await this.prisma.client.syncRun.create({
        data: {
          trigger: input.trigger,
          mode: input.mode,
          scope: input.scope,
          status: 'RUNNING',
          previousMakesDigest: input.previousMakesDigest,
        },
        select: { id: true },
      });
      return run.id;
    } catch (cause) {
      throw new PersistenceError('Failed to open sync run', { cause });
    }
  }

  async close(runId: string, input: CloseSyncRunInput): Promise<SyncRunRecord> {
    try {
      const existing = await this.prisma.client.syncRun.findUniqueOrThrow({
        where: { id: runId },
        select: { startedAt: true },
      });

      const finishedAt = new Date();

      const row = await this.prisma.client.syncRun.update({
        where: { id: runId },
        data: {
          status: input.status,
          finishedAt,
          durationMs: finishedAt.getTime() - existing.startedAt.getTime(),
          makesDigest: input.makesDigest,
          rosterChanged: input.rosterChanged,
          error: input.error ?? null,
          ...(input.details === undefined
            ? {}
            : { details: input.details as Prisma.InputJsonValue }),
          ...input.counts,
        },
      });

      return row;
    } catch (cause) {
      throw new PersistenceError(`Failed to close sync run ${runId}`, { cause });
    }
  }

  async lastSuccessfulDigest(): Promise<string | null> {
    const row = await this.prisma.client.syncRun.findFirst({
      where: {
        status: { in: ['COMPLETED', 'PARTIAL'] },
        mode: 'APPLY',
        makesDigest: { not: null },
      },
      orderBy: { startedAt: 'desc' },
      select: { makesDigest: true },
    });

    return row?.makesDigest ?? null;
  }

  async lastSuccessfulAt(): Promise<Date | null> {
    const row = await this.prisma.client.syncRun.findFirst({
      where: { status: 'COMPLETED', mode: 'APPLY' },
      orderBy: { startedAt: 'desc' },
      select: { finishedAt: true },
    });

    return row?.finishedAt ?? null;
  }

  async latest(): Promise<SyncRunRecord | null> {
    const row = await this.prisma.client.syncRun.findFirst({ orderBy: { startedAt: 'desc' } });
    return row;
  }

  async findById(runId: string): Promise<SyncRunRecord | null> {
    const row = await this.prisma.client.syncRun.findUnique({ where: { id: runId } });
    return row;
  }

  async markInterruptedAsFailed(startedBefore: Date): Promise<number> {
    const result = await this.prisma.client.syncRun.updateMany({
      where: { status: 'RUNNING', startedAt: { lt: startedBefore } },
      data: {
        status: 'FAILED',
        error: 'Interrupted — process exited before the run completed',
        finishedAt: new Date(),
      },
    });

    return result.count;
  }
}
