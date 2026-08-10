import { Field, ID, Int, ObjectType, registerEnumType } from '@nestjs/graphql';

@ObjectType({ description: 'A category of vehicle, as classified by NHTSA vPIC.' })
export class VehicleTypeDto {
  @Field(() => ID, { description: 'Upstream VehicleTypeId.' })
  typeId!: string;

  @Field(() => String, { description: 'Human-readable type name, e.g. "Passenger Car".' })
  typeName!: string;
}

@ObjectType({ description: 'A vehicle manufacturer and the vehicle types it produces.' })
export class MakeDto {
  @Field(() => ID, { description: 'Upstream Make_ID.' })
  makeId!: string;

  @Field(() => String, { description: 'Manufacturer name as reported upstream.' })
  makeName!: string;

  @Field(() => [VehicleTypeDto], {
    description:
      'Vehicle types for this make. Batched per request; fetched from upstream on demand when older than the freshness window.',
  })
  vehicleTypes?: VehicleTypeDto[];

  @Field(() => Date, {
    nullable: true,
    description: 'When these types were last confirmed against upstream; null if never.',
  })
  typesSyncedAt?: Date | null;

  @Field(() => Boolean, {
    description:
      'True when the types served are past the freshness window or a refresh was skipped because the per-request fetch budget was reached.',
  })
  typesStale?: boolean;
}

@ObjectType({ description: 'A make paired with its opaque pagination cursor.' })
export class MakeEdgeDto {
  @Field(() => String, { description: 'Opaque cursor for this row; pass as `after`.' })
  cursor!: string;

  @Field(() => MakeDto)
  node!: MakeDto;
}

@ObjectType()
export class PageInfoDto {
  @Field(() => Boolean)
  hasNextPage!: boolean;

  @Field(() => Boolean)
  hasPreviousPage!: boolean;

  @Field(() => String, { nullable: true })
  startCursor!: string | null;

  @Field(() => String, { nullable: true })
  endCursor!: string | null;
}

@ObjectType({ description: 'A page of makes.' })
export class MakeConnectionDto {
  @Field(() => [MakeEdgeDto], { description: 'Rows with cursors, for paging.' })
  edges!: MakeEdgeDto[];

  @Field(() => [MakeDto], {
    description:
      'The same rows unwrapped. This is the required output shape exactly, unlike `edges`, which nests each row under `node`.',
  })
  nodes!: MakeDto[];

  @Field(() => PageInfoDto)
  pageInfo!: PageInfoDto;

  @Field(() => Int, { description: 'Total rows matching the filter, ignoring pagination.' })
  totalCount!: number;
}

export enum SyncTriggerEnum {
  STARTUP = 'STARTUP',
  CRON = 'CRON',
  MANUAL = 'MANUAL',
  ON_DEMAND = 'ON_DEMAND',
}

export enum SyncModeEnum {
  APPLY = 'APPLY',
  DRY_RUN = 'DRY_RUN',
}

export enum SyncStatusEnum {
  RUNNING = 'RUNNING',
  COMPLETED = 'COMPLETED',
  PARTIAL = 'PARTIAL',
  FAILED = 'FAILED',
}

registerEnumType(SyncTriggerEnum, { name: 'SyncTrigger' });
registerEnumType(SyncModeEnum, { name: 'SyncMode' });
registerEnumType(SyncStatusEnum, { name: 'SyncStatus' });

@ObjectType({ description: 'Counts recorded for an ingestion run.' })
export class SyncStatsDto {
  @Field(() => Int) makesTotal!: number;
  @Field(() => Int) makesAdded!: number;
  @Field(() => Int) makesRenamed!: number;
  @Field(() => Int) makesRemoved!: number;
  @Field(() => Int) makesUnchanged!: number;
  @Field(() => Int) typesFetched!: number;
  @Field(() => Int) typesChanged!: number;
  @Field(() => Int) typesUnchanged!: number;
  @Field(() => Int) typesFailed!: number;
  @Field(() => Int) skippedEntries!: number;
}

@ObjectType({ description: 'One ingestion run: what it compared against and how it ended.' })
export class SyncRunDto {
  @Field(() => ID) id!: string;
  @Field(() => SyncTriggerEnum) trigger!: SyncTriggerEnum;
  @Field(() => SyncModeEnum) mode!: SyncModeEnum;
  @Field(() => SyncStatusEnum) status!: SyncStatusEnum;
  @Field(() => Date) startedAt!: Date;
  @Field(() => Date, { nullable: true }) finishedAt!: Date | null;
  @Field(() => Int, { nullable: true }) durationMs!: number | null;

  @Field(() => String, { nullable: true, description: 'Roster signature this run produced.' })
  makesDigest!: string | null;

  @Field(() => String, {
    nullable: true,
    description: 'Signature it compared against, so a run explains its own verdict.',
  })
  previousMakesDigest!: string | null;

  @Field(() => Boolean, { nullable: true })
  rosterChanged!: boolean | null;

  @Field(() => SyncStatsDto)
  stats!: SyncStatsDto;

  @Field(() => String, { nullable: true })
  error!: string | null;
}

@ObjectType({ description: 'How much of the dataset currently has fresh vehicle types.' })
export class DataCompletenessDto {
  @Field(() => Int) totalMakes!: number;
  @Field(() => Int) freshMakes!: number;

  @Field(() => Number, { description: 'freshMakes / totalMakes, 1 when there are no makes.' })
  ratio!: number;
}
