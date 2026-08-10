import { Injectable } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import type { RosterDiff } from '../../domain/diff/roster-diff';
import { PersistenceError } from '../../domain/errors/domain-error';
import type { Make, MakeWithTypes, VehicleType } from '../../domain/model/vehicle';
import type {
  MakeFilter,
  MakePage,
  MakeRepositoryPort,
  MakeTypesState,
  RosterApplyResult,
  TypesWriteResult,
} from '../../domain/ports/make-repository.port';
import { PrismaService } from './prisma.service';

const CHUNK_SIZE = 1_000;

function chunk<T>(items: readonly T[], size: number): T[][] {
  const out: T[][] = [];
  for (let i = 0; i < items.length; i += size) {
    out.push(items.slice(i, i + size));
  }
  return out;
}

@Injectable()
export class MakeRepository implements MakeRepositoryPort {
  constructor(private readonly prisma: PrismaService) {}

  async listRoster(): Promise<Make[]> {
    return this.prisma.client.make.findMany({
      select: { makeId: true, makeName: true },
      orderBy: { makeId: 'asc' },
    });
  }

  async applyRosterDiff(diff: RosterDiff, now: Date): Promise<RosterApplyResult> {
    try {
      await this.prisma.raw.$transaction(async (tx) => {
        const revivedIds = new Set<number>();
        for (const batch of chunk(diff.added, CHUNK_SIZE)) {
          const existing = await tx.make.findMany({
            where: { makeId: { in: batch.map((make) => make.makeId) } },
            select: { makeId: true },
          });
          existing.forEach((row) => revivedIds.add(row.makeId));
        }

        const freshMakes = diff.added.filter((make) => !revivedIds.has(make.makeId));
        for (const batch of chunk(freshMakes, CHUNK_SIZE)) {
          await tx.make.createMany({
            data: batch.map((make) => ({
              makeId: make.makeId,
              makeName: make.makeName,
              firstSeenAt: now,
              lastSeenAt: now,
            })),
            skipDuplicates: true,
          });
        }

        for (const make of diff.added.filter((candidate) => revivedIds.has(candidate.makeId))) {
          await tx.make.update({
            where: { makeId: make.makeId },
            data: { makeName: make.makeName, lastSeenAt: now, deletedAt: null },
          });
        }

        for (const { current } of diff.renamed) {
          await tx.make.update({
            where: { makeId: current.makeId },
            data: { makeName: current.makeName, lastSeenAt: now, deletedAt: null },
          });
        }

        for (const batch of chunk(diff.removed, CHUNK_SIZE)) {
          await tx.make.updateMany({
            where: { makeId: { in: batch.map((make) => make.makeId) } },
            data: { deletedAt: now },
          });
        }

        for (const batch of chunk(diff.unchanged, CHUNK_SIZE)) {
          await tx.make.updateMany({
            where: { makeId: { in: batch.map((make) => make.makeId) } },
            data: { lastSeenAt: now, deletedAt: null },
          });
        }
      });
    } catch (cause) {
      throw new PersistenceError('Failed to apply roster diff', { cause });
    }

    return {
      added: diff.added.length,
      renamed: diff.renamed.length,
      removed: diff.removed.length,
      unchanged: diff.unchanged.length,
    };
  }

  async getTypesState(makeIds: readonly number[]): Promise<MakeTypesState[]> {
    if (makeIds.length === 0) {
      return [];
    }

    return this.prisma.client.make.findMany({
      where: { makeId: { in: [...makeIds] } },
      select: { makeId: true, typesDigest: true, typesSyncedAt: true },
    });
  }

  async writeVehicleTypes(
    makeId: number,
    types: readonly VehicleType[],
    digest: string,
    now: Date,
  ): Promise<TypesWriteResult> {
    try {
      return await this.prisma.raw.$transaction(async (tx) => {
        const existing = await tx.make.findUnique({
          where: { makeId },
          select: { typesDigest: true },
        });

        if (existing?.typesDigest === digest) {
          await tx.make.update({ where: { makeId }, data: { typesSyncedAt: now } });
          return { changed: false };
        }

        if (types.length > 0) {
          await tx.vehicleType.createMany({
            data: types.map((type) => ({ typeId: type.typeId, typeName: type.typeName })),
            skipDuplicates: true,
          });
        }

        await tx.makeVehicleType.deleteMany({ where: { makeId } });

        if (types.length > 0) {
          await tx.makeVehicleType.createMany({
            data: types.map((type) => ({ makeId, typeId: type.typeId })),
            skipDuplicates: true,
          });
        }

        await tx.make.update({
          where: { makeId },
          data: { typesDigest: digest, typesSyncedAt: now },
        });

        return { changed: true };
      });
    } catch (cause) {
      throw new PersistenceError(`Failed to write vehicle types for make ${makeId}`, { cause });
    }
  }

  async touchTypesSyncedAt(makeIds: readonly number[], now: Date): Promise<void> {
    if (makeIds.length === 0) {
      return;
    }

    for (const batch of chunk(makeIds, CHUNK_SIZE)) {
      await this.prisma.client.make.updateMany({
        where: { makeId: { in: batch } },
        data: { typesSyncedAt: now },
      });
    }
  }

  async findStaleMakeIds(cutoff: Date, limit?: number): Promise<number[]> {
    const rows = await this.prisma.client.make.findMany({
      where: {
        OR: [{ typesSyncedAt: null }, { typesSyncedAt: { lt: cutoff } }],
      },
      select: { makeId: true },
      orderBy: [{ typesSyncedAt: { sort: 'asc', nulls: 'first' } }, { makeId: 'asc' }],
      ...(limit === undefined ? {} : { take: limit }),
    });

    return rows.map((row) => row.makeId);
  }

  async findTypesByMakeIds(makeIds: readonly number[]): Promise<Map<number, VehicleType[]>> {
    const result = new Map<number, VehicleType[]>(makeIds.map((id) => [id, []]));
    if (makeIds.length === 0) {
      return result;
    }

    const rows = await this.prisma.client.makeVehicleType.findMany({
      where: { makeId: { in: [...makeIds] } },
      select: { makeId: true, vehicleType: { select: { typeId: true, typeName: true } } },
      orderBy: [{ makeId: 'asc' }, { typeId: 'asc' }],
    });

    for (const row of rows) {
      result.get(row.makeId)?.push(row.vehicleType);
    }

    return result;
  }

  async findMakeById(makeId: number): Promise<MakeWithTypes | null> {
    const make = await this.prisma.client.make.findFirst({
      where: { makeId },
      select: {
        makeId: true,
        makeName: true,
        vehicleTypes: {
          select: { vehicleType: { select: { typeId: true, typeName: true } } },
          orderBy: { typeId: 'asc' },
        },
      },
    });

    if (make === null) {
      return null;
    }

    return {
      makeId: make.makeId,
      makeName: make.makeName,
      vehicleTypes: make.vehicleTypes.map((link) => link.vehicleType),
    };
  }

  private buildWhere(filter: MakeFilter): Prisma.MakeWhereInput {
    const where: Prisma.MakeWhereInput = {};

    if (filter.nameContains !== undefined && filter.nameContains !== '') {
      where.makeName = { contains: filter.nameContains, mode: 'insensitive' };
    }

    if (filter.vehicleTypeIds !== undefined && filter.vehicleTypeIds.length > 0) {
      where.AND = filter.vehicleTypeIds.map((typeId) => ({
        vehicleTypes: { some: { typeId } },
      }));
    }

    return where;
  }

  async listMakes(
    filter: MakeFilter,
    first: number,
    afterMakeId: number | null,
  ): Promise<MakePage> {
    const where = this.buildWhere(filter);
    if (afterMakeId !== null) {
      where.makeId = { gt: afterMakeId };
    }

    const rows = await this.prisma.client.make.findMany({
      where,
      select: { makeId: true, makeName: true },
      orderBy: { makeId: 'asc' },
      take: first + 1,
    });

    const hasNextPage = rows.length > first;
    const page = hasNextPage ? rows.slice(0, first) : rows;
    const typesByMake = await this.findTypesByMakeIds(page.map((row) => row.makeId));

    return {
      makes: page.map((row) => ({
        makeId: row.makeId,
        makeName: row.makeName,
        vehicleTypes: typesByMake.get(row.makeId) ?? [],
      })),
      hasNextPage,
    };
  }

  async countMakes(filter: MakeFilter): Promise<number> {
    return this.prisma.client.make.count({ where: this.buildWhere(filter) });
  }

  async listVehicleTypes(): Promise<VehicleType[]> {
    return this.prisma.client.vehicleType.findMany({
      select: { typeId: true, typeName: true },
      orderBy: { typeId: 'asc' },
    });
  }

  async dataCompleteness(cutoff: Date): Promise<{ total: number; fresh: number }> {
    const [total, fresh] = await Promise.all([
      this.prisma.client.make.count(),
      this.prisma.client.make.count({ where: { typesSyncedAt: { gte: cutoff } } }),
    ]);

    return { total, fresh };
  }
}
