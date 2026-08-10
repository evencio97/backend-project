import { Inject } from '@nestjs/common';
import { GraphQLError } from 'graphql';
import { Args, Context, ID, Int, Parent, Query, ResolveField, Resolver } from '@nestjs/graphql';
import { CONFIG, type AppConfig } from '../../config/configuration';
import { decodeCursor, encodeCursor } from '../../domain/pagination/cursor';
import {
  MAKE_REPOSITORY,
  type MakeFilter,
  type MakeRepositoryPort,
} from '../../domain/ports/make-repository.port';
import {
  SYNC_RUN_REPOSITORY,
  type SyncRunRepositoryPort,
} from '../../domain/ports/sync-run-repository.port';
import { stalenessCutoff } from '../../domain/freshness/freshness';
import type { GraphQLLoaders } from './loaders/make.loaders';
import { isStaleOutcome } from './loaders/make.loaders';
import { MakeFilterInput } from './types/make-filter.input';
import {
  DataCompletenessDto,
  MakeConnectionDto,
  MakeDto,
  SyncRunDto,
  VehicleTypeDto,
} from './types/vehicle.types';

interface GqlContext {
  loaders: GraphQLLoaders;
}

@Resolver(() => MakeDto)
export class MakeResolver {
  constructor(
    @Inject(CONFIG) private readonly config: AppConfig,
    @Inject(MAKE_REPOSITORY) private readonly repository: MakeRepositoryPort,
    @Inject(SYNC_RUN_REPOSITORY) private readonly runs: SyncRunRepositoryPort,
  ) {}

  @Query(() => MakeConnectionDto, {
    name: 'makes',
    description:
      'Paginated makes. Use `nodes` for the plain unified shape, or `edges` when you need cursors.',
  })
  async makes(
    @Args('filter', { type: () => MakeFilterInput, nullable: true }) filter: MakeFilterInput | null,
    @Args('first', { type: () => Int, nullable: true, defaultValue: 50 }) first: number,
    @Args('after', { type: () => String, nullable: true }) after: string | null,
  ): Promise<MakeConnectionDto> {
    const pageSize = this.validatePageSize(first);
    const afterMakeId = this.decodeAfter(after);
    const domainFilter = this.toDomainFilter(filter);

    const [page, totalCount] = await Promise.all([
      this.repository.listMakes(domainFilter, pageSize, afterMakeId),
      this.repository.countMakes(domainFilter),
    ]);

    const nodes: MakeDto[] = page.makes.map((make) => ({
      makeId: String(make.makeId),
      makeName: make.makeName,
    }));

    const edges = page.makes.map((make, index) => ({
      cursor: encodeCursor(make.makeId),
      node: nodes[index]!,
    }));

    return {
      edges,
      nodes,
      totalCount,
      pageInfo: {
        hasNextPage: page.hasNextPage,
        hasPreviousPage: afterMakeId !== null,
        startCursor: edges[0]?.cursor ?? null,
        endCursor: edges[edges.length - 1]?.cursor ?? null,
      },
    };
  }

  @Query(() => MakeDto, { name: 'make', nullable: true, description: 'A single make by id.' })
  async make(@Args('makeId', { type: () => ID }) makeId: string): Promise<MakeDto | null> {
    const parsed = this.parseId(makeId, 'makeId');
    const found = await this.repository.findMakeById(parsed);

    return found === null ? null : { makeId: String(found.makeId), makeName: found.makeName };
  }

  @Query(() => [VehicleTypeDto], {
    name: 'vehicleTypes',
    description: 'Every distinct vehicle type currently stored.',
  })
  async vehicleTypes(): Promise<VehicleTypeDto[]> {
    const types = await this.repository.listVehicleTypes();
    return types.map((type) => ({ typeId: String(type.typeId), typeName: type.typeName }));
  }

  @Query(() => SyncRunDto, {
    name: 'latestSync',
    nullable: true,
    description: 'Most recent ingestion run — observability without shell access.',
  })
  async latestSync(): Promise<SyncRunDto | null> {
    const run = await this.runs.latest();
    if (run === null) {
      return null;
    }

    return {
      id: run.id,
      trigger: run.trigger as SyncRunDto['trigger'],
      mode: run.mode as SyncRunDto['mode'],
      status: run.status as SyncRunDto['status'],
      startedAt: run.startedAt,
      finishedAt: run.finishedAt,
      durationMs: run.durationMs,
      makesDigest: run.makesDigest,
      previousMakesDigest: run.previousMakesDigest,
      rosterChanged: run.rosterChanged,
      error: run.error,
      stats: {
        makesTotal: run.makesTotal,
        makesAdded: run.makesAdded,
        makesRenamed: run.makesRenamed,
        makesRemoved: run.makesRemoved,
        makesUnchanged: run.makesUnchanged,
        typesFetched: run.typesFetched,
        typesChanged: run.typesChanged,
        typesUnchanged: run.typesUnchanged,
        typesFailed: run.typesFailed,
        skippedEntries: run.skippedEntries,
      },
    };
  }

  @Query(() => DataCompletenessDto, {
    name: 'dataCompleteness',
    description: 'Fraction of makes whose vehicle types are within the freshness window.',
  })
  async dataCompleteness(): Promise<DataCompletenessDto> {
    const cutoff = stalenessCutoff(new Date(), this.config.sync.typesTtlMs);
    const { total, fresh } = await this.repository.dataCompleteness(cutoff);

    return {
      totalMakes: total,
      freshMakes: fresh,
      ratio: total === 0 ? 1 : fresh / total,
    };
  }

  @ResolveField('vehicleTypes', () => [VehicleTypeDto])
  async resolveVehicleTypes(
    @Parent() make: MakeDto,
    @Context() context: GqlContext,
  ): Promise<VehicleTypeDto[]> {
    const types = await context.loaders.vehicleTypes.load(Number(make.makeId));
    return types.map((type) => ({ typeId: String(type.typeId), typeName: type.typeName }));
  }

  @ResolveField(() => Date, { nullable: true })
  async typesSyncedAt(
    @Parent() make: MakeDto,
    @Context() context: GqlContext,
  ): Promise<Date | null> {
    const makeId = Number(make.makeId);

    await context.loaders.vehicleTypes.load(makeId);
    const state = await context.loaders.makeState.load(makeId);

    return state?.typesSyncedAt ?? null;
  }

  @ResolveField(() => Boolean)
  async typesStale(@Parent() make: MakeDto, @Context() context: GqlContext): Promise<boolean> {
    const makeId = Number(make.makeId);

    await context.loaders.vehicleTypes.load(makeId);
    const state = await context.loaders.makeState.load(makeId);

    return isStaleOutcome(
      context.loaders.outcomes.get(makeId),
      state,
      new Date(),
      this.config.sync.typesTtlMs,
    );
  }

  private validatePageSize(first: number): number {
    if (!Number.isInteger(first) || first < 1) {
      throw badInput('`first` must be a positive integer.');
    }
    if (first > this.config.graphql.maxPageSize) {
      throw badInput(`\`first\` may not exceed ${this.config.graphql.maxPageSize}.`);
    }
    return first;
  }

  private decodeAfter(after: string | null): number | null {
    if (after === null || after === undefined) {
      return null;
    }

    const decoded = decodeCursor(after);
    if (decoded === null) {
      throw badInput('`after` is not a valid cursor.');
    }
    return decoded;
  }

  private parseId(value: string, field: string): number {
    if (!/^\d+$/.test(value)) {
      throw badInput(`\`${field}\` must be a numeric id.`);
    }
    return Number(value);
  }

  private toDomainFilter(filter: MakeFilterInput | null): MakeFilter {
    if (filter === null || filter === undefined) {
      return {};
    }

    const result: { nameContains?: string; vehicleTypeIds?: number[] } = {};

    if (filter.nameContains !== undefined && filter.nameContains !== null) {
      result.nameContains = filter.nameContains;
    }
    if (filter.vehicleTypeIds !== undefined && filter.vehicleTypeIds !== null) {
      result.vehicleTypeIds = filter.vehicleTypeIds.map((id) => this.parseId(id, 'vehicleTypeIds'));
    }

    return result;
  }
}

function badInput(message: string): GraphQLError {
  return new GraphQLError(message, { extensions: { code: 'BAD_USER_INPUT' } });
}
