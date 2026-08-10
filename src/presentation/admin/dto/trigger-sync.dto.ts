import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';

export class TriggerSyncDto {
  @ApiPropertyOptional({
    enum: ['ROSTER', 'TYPES', 'FULL'],
    default: 'FULL',
    description:
      'ROSTER syncs the make list only (~1s). TYPES sweeps vehicle types. FULL does both.',
  })
  scope?: string;

  @ApiPropertyOptional({
    enum: ['apply', 'dry_run'],
    default: 'apply',
    description:
      'dry_run reports what would change and writes nothing; it is awaited and returns the full record. apply is accepted and runs in the background.',
  })
  mode?: string;

  @ApiPropertyOptional({
    description: 'Bypasses both the roster digest short-circuit and the per-make TTL.',
    default: false,
  })
  force?: boolean;

  @ApiPropertyOptional({
    description: 'Caps how many makes the sweep processes. Useful for a fast smoke run.',
    example: 50,
  })
  makeLimit?: number;
}

export class SyncAcceptedDto {
  @ApiProperty({ example: 'accepted' })
  status!: string;

  @ApiProperty({ example: 'FULL' })
  scope!: string;

  @ApiProperty({ example: 'Sync started; poll /internal/sync/:runId.' })
  message!: string;
}

export class SyncRunRecordDto {
  @ApiProperty({ format: 'uuid' })
  id!: string;

  @ApiProperty({ enum: ['STARTUP', 'CRON', 'MANUAL', 'ON_DEMAND'] })
  trigger!: string;

  @ApiProperty({ enum: ['APPLY', 'DRY_RUN'] })
  mode!: string;

  @ApiProperty({ enum: ['RUNNING', 'COMPLETED', 'PARTIAL', 'FAILED'] })
  status!: string;

  @ApiProperty({ description: 'Roster signature this run produced.', nullable: true })
  makesDigest!: string | null;

  @ApiProperty({
    description: 'Signature it compared against, so a run explains its own verdict.',
    nullable: true,
  })
  previousMakesDigest!: string | null;

  @ApiProperty({ nullable: true })
  rosterChanged!: boolean | null;

  @ApiProperty() makesTotal!: number;
  @ApiProperty() makesAdded!: number;
  @ApiProperty() makesRenamed!: number;
  @ApiProperty() makesRemoved!: number;
  @ApiProperty() makesUnchanged!: number;
  @ApiProperty() typesFetched!: number;
  @ApiProperty() typesChanged!: number;
  @ApiProperty() typesUnchanged!: number;
  @ApiProperty() typesFailed!: number;
  @ApiProperty() skippedEntries!: number;

  @ApiProperty({ nullable: true }) durationMs!: number | null;
  @ApiProperty({ nullable: true }) error!: string | null;
}

export class IncompleteExportDto {
  @ApiProperty({ example: 'INCOMPLETE_DATASET' })
  error!: string;

  @ApiProperty({ example: 0.42, description: 'Fraction of makes with fresh vehicle types.' })
  completeness!: number;

  @ApiProperty() totalMakes!: number;
  @ApiProperty() freshMakes!: number;
  @ApiProperty() message!: string;
}
