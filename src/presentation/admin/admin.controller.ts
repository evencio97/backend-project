import {
  BadRequestException,
  Body,
  Controller,
  Get,
  HttpCode,
  Inject,
  NotFoundException,
  Param,
  Post,
  Query,
  Res,
  UseGuards,
} from '@nestjs/common';
import {
  ApiHeader,
  ApiNotFoundResponse,
  ApiOkResponse,
  ApiOperation,
  ApiParam,
  ApiQuery,
  ApiResponse,
  ApiTags,
} from '@nestjs/swagger';
import type { Response } from 'express';
import { PinoLogger } from 'nestjs-pino';
import { SyncScheduler } from '../../application/sync/sync.scheduler';
import { SyncUseCase, type SyncRequest } from '../../application/sync/sync.use-case';
import { CONFIG, type AppConfig } from '../../config/configuration';
import { stalenessCutoff } from '../../domain/freshness/freshness';
import { toUnifiedMake } from '../../domain/model/vehicle';
import { MAKE_REPOSITORY, type MakeRepositoryPort } from '../../domain/ports/make-repository.port';
import {
  SYNC_RUN_REPOSITORY,
  type SyncRunRepositoryPort,
  type SyncScopeName,
} from '../../domain/ports/sync-run-repository.port';
import { AdminKeyGuard } from './admin-key.guard';
import {
  IncompleteExportDto,
  SyncAcceptedDto,
  SyncRunRecordDto,
  TriggerSyncDto,
} from './dto/trigger-sync.dto';

const SCOPES: SyncScopeName[] = ['ROSTER', 'TYPES', 'FULL'];
const EXPORT_PAGE = 500;

@ApiTags('internal')
@ApiHeader({
  name: 'x-admin-key',
  required: true,
  description:
    'Admin key. Every route answers 404 without a valid one, so the surface is not advertised.',
})
@ApiNotFoundResponse({ description: 'Missing or invalid admin key, or unknown resource.' })
@Controller('internal')
@UseGuards(AdminKeyGuard)
export class AdminController {
  constructor(
    @Inject(CONFIG) private readonly config: AppConfig,
    @Inject(MAKE_REPOSITORY) private readonly repository: MakeRepositoryPort,
    @Inject(SYNC_RUN_REPOSITORY) private readonly runs: SyncRunRepositoryPort,
    private readonly syncUseCase: SyncUseCase,
    private readonly scheduler: SyncScheduler,
    private readonly logger: PinoLogger,
  ) {
    this.logger.setContext(AdminController.name);
  }

  @Post('sync')
  @HttpCode(202)
  @ApiOperation({
    summary: 'Trigger an ingestion run',
    description:
      'An apply run is accepted and executed in the background because a full sweep takes ~18-22 minutes. A dry run writes nothing and is awaited, returning the full record.',
  })
  @ApiResponse({
    status: 202,
    description: 'Run accepted or dry-run completed.',
    type: SyncAcceptedDto,
  })
  @ApiResponse({ status: 400, description: 'Unknown scope.' })
  async triggerSync(@Body() body: TriggerSyncDto) {
    const scope = this.parseScope(body.scope);
    const dryRun = (body.mode ?? 'apply').toLowerCase() === 'dry_run';

    const request: SyncRequest = {
      trigger: 'MANUAL',
      scope,
      ...(dryRun ? { dryRun: true } : {}),
      ...(body.force === true ? { force: true } : {}),
      ...(body.makeLimit === undefined ? {} : { makeLimit: body.makeLimit }),
    };

    if (dryRun) {
      const record = await this.syncUseCase.execute(request);
      return { runId: record.id, status: record.status, mode: record.mode, record };
    }

    void this.scheduler.trigger(request);
    return { status: 'accepted', scope, message: 'Sync started; poll /internal/sync/:runId.' };
  }

  @Get('sync/:runId')
  @ApiOperation({ summary: 'Fetch one ingestion run' })
  @ApiParam({ name: 'runId', format: 'uuid' })
  @ApiOkResponse({ type: SyncRunRecordDto })
  async getRun(@Param('runId') runId: string) {
    const record = await this.runs.findById(runId);
    if (record === null) {
      throw new NotFoundException(`No sync run with id ${runId}`);
    }
    return record;
  }

  @Get('export')
  @ApiOperation({
    summary: 'Stream the full unified JSON document',
    description:
      'Cursor-walked and streamed so memory stays flat. The GraphQL surface caps pages at 100 and deliberately cannot serve this. Response carries X-Sync-Completeness, X-Total-Makes and X-Last-Sweep-At.',
  })
  @ApiQuery({ name: 'format', required: false, enum: ['json', 'ndjson'] })
  @ApiQuery({
    name: 'requireComplete',
    required: false,
    description: 'When true, returns 409 instead of a partial dataset.',
  })
  @ApiOkResponse({ description: 'Array of makes, each with its vehicle types.' })
  @ApiResponse({ status: 409, description: 'Dataset incomplete.', type: IncompleteExportDto })
  async export(
    @Res() response: Response,
    @Query('format') format = 'json',
    @Query('requireComplete') requireComplete?: string,
  ): Promise<void> {
    const ndjson = format.toLowerCase() === 'ndjson';
    const cutoff = stalenessCutoff(new Date(), this.config.sync.typesTtlMs);
    const { total, fresh } = await this.repository.dataCompleteness(cutoff);
    const completeness = total === 0 ? 1 : fresh / total;

    if (requireComplete === 'true' && completeness < 1) {
      response.status(409).json({
        error: 'INCOMPLETE_DATASET',
        completeness,
        totalMakes: total,
        freshMakes: fresh,
        message: 'Run a full sweep before requesting a guaranteed-complete export.',
      });
      return;
    }

    const lastSweep = await this.runs.lastSuccessfulAt();

    response.setHeader('Content-Type', ndjson ? 'application/x-ndjson' : 'application/json');
    response.setHeader('X-Sync-Completeness', completeness.toFixed(4));
    response.setHeader('X-Total-Makes', String(total));
    response.setHeader('X-Last-Sweep-At', lastSweep?.toISOString() ?? 'never');

    if (!ndjson) {
      response.write('[');
    }

    let cursor: number | null = null;
    let written = 0;

    for (;;) {
      const page = await this.repository.listMakes({}, EXPORT_PAGE, cursor);
      if (page.makes.length === 0) {
        break;
      }

      for (const make of page.makes) {
        const unified = toUnifiedMake(make);
        if (ndjson) {
          response.write(`${JSON.stringify(unified)}\n`);
        } else {
          response.write(`${written === 0 ? '' : ','}${JSON.stringify(unified)}`);
        }
        written += 1;
      }

      if (!page.hasNextPage) {
        break;
      }
      cursor = page.makes[page.makes.length - 1]?.makeId ?? null;
      if (cursor === null) {
        break;
      }
    }

    if (!ndjson) {
      response.write(']');
    }

    this.logger.info(
      { event: 'export_completed', written, completeness, format: ndjson ? 'ndjson' : 'json' },
      'export completed',
    );
    response.end();
  }

  private parseScope(scope: string | undefined): SyncScopeName {
    const normalised = (scope ?? 'FULL').toUpperCase() as SyncScopeName;
    if (!SCOPES.includes(normalised)) {
      throw new BadRequestException(`scope must be one of ${SCOPES.join(', ')}`);
    }
    return normalised;
  }
}
