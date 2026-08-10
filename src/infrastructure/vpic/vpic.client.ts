import { brotliDecompressSync, gunzipSync, inflateSync } from 'node:zlib';
import { Inject, Injectable, Optional, type OnModuleDestroy } from '@nestjs/common';
import { PinoLogger } from 'nestjs-pino';
import { Agent, request, type Dispatcher } from 'undici';
import { CONFIG, type AppConfig } from '../../config/configuration';
import {
  DomainError,
  TransientUpstreamError,
  isRetryable,
  upstreamErrorFor,
} from '../../domain/errors/domain-error';
import type {
  FetchOptions,
  MakesSourcePort,
  RosterFetchResult,
  VehicleTypesFetchResult,
} from '../../domain/ports/makes-source.port';
import { parseMakes } from '../../domain/transform/makes';
import { parseVehicleTypes } from '../../domain/transform/vehicle-types';
import { MetricsService } from '../observability/metrics.service';
import { fullJitterDelay, type BackoffConfig } from './backoff';
import { CircuitBreaker } from './circuit-breaker';
import { parseVpicXml } from './xml-parser';

const sleep = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));

export interface VpicClientDeps {
  readonly backoff?: BackoffConfig;
  readonly breaker?: CircuitBreaker;
  readonly delay?: (ms: number) => Promise<void>;
  readonly random?: () => number;

  readonly dispatcher?: Dispatcher;
}

@Injectable()
export class VpicClient implements MakesSourcePort, OnModuleDestroy {
  private readonly agent: Dispatcher;
  private readonly ownsAgent: boolean;
  private readonly breaker: CircuitBreaker;
  private readonly backoff: BackoffConfig;
  private readonly delay: (ms: number) => Promise<void>;
  private readonly random: () => number;

  constructor(
    @Inject(CONFIG) private readonly config: AppConfig,
    private readonly logger: PinoLogger,
    private readonly metrics: MetricsService,

    @Optional() deps: VpicClientDeps = {},
  ) {
    this.logger.setContext(VpicClient.name);

    this.ownsAgent = deps.dispatcher === undefined;
    this.agent =
      deps.dispatcher ??
      new Agent({
        connections: config.sync.concurrency,
        keepAliveTimeout: 30_000,
        keepAliveMaxTimeout: 60_000,
      });

    this.breaker = deps.breaker ?? new CircuitBreaker({ failureThreshold: 10, openMs: 30_000 });
    this.backoff = deps.backoff ?? { baseMs: 250, maxMs: 10_000 };
    this.delay = deps.delay ?? sleep;
    this.random = deps.random ?? Math.random;
  }

  async onModuleDestroy(): Promise<void> {
    if (this.ownsAgent) {
      await this.agent.close();
    }
  }

  circuitState(): string {
    return this.breaker.currentState();
  }

  async fetchAllMakes(options: FetchOptions = {}): Promise<RosterFetchResult> {
    const xml = await this.get('/getallmakes?format=XML', options);
    const parsed = parseMakes(parseVpicXml(xml));

    if (parsed.declaredCount !== null && parsed.declaredCount !== parsed.makes.length) {
      this.logger.warn(
        {
          event: 'roster_count_mismatch',
          declaredCount: parsed.declaredCount,
          parsedCount: parsed.makes.length,
          skipped: parsed.skipped.length,
        },
        'upstream roster count does not match parsed rows',
      );
    }

    return parsed;
  }

  async fetchVehicleTypes(
    makeId: number,
    options: FetchOptions = {},
  ): Promise<VehicleTypesFetchResult> {
    const xml = await this.get(`/GetVehicleTypesForMakeId/${makeId}?format=xml`, options);
    const parsed = parseVehicleTypes(parseVpicXml(xml));

    return { makeId, ...parsed };
  }

  private async get(path: string, options: FetchOptions): Promise<string> {
    const endpoint = path.startsWith('/getallmakes') ? 'getallmakes' : 'vehicleTypesForMakeId';
    const timeoutMs = options.timeoutMs ?? this.config.vpic.timeoutMs;
    const url = `${this.config.vpic.baseUrl}${path}`;
    const maxAttempts = this.config.vpic.maxRetries + 1;

    let lastError: unknown;

    for (let attempt = 0; attempt < maxAttempts; attempt += 1) {
      if (!this.breaker.canAttempt()) {
        this.metrics.upstreamRequests.inc({ endpoint, outcome: 'circuit_open' });
        throw new TransientUpstreamError(`Circuit open, refusing request to ${path}`);
      }

      try {
        const body = await this.attempt(url, timeoutMs, options.signal, endpoint);
        this.breaker.recordSuccess();
        this.metrics.recordCircuitState(this.breaker.currentState());
        return body;
      } catch (error) {
        lastError = error;
        this.breaker.recordFailure();
        this.metrics.recordCircuitState(this.breaker.currentState());

        const canRetry = isRetryable(error) && attempt < maxAttempts - 1;
        if (!canRetry) {
          break;
        }

        this.metrics.upstreamRetries.inc({ reason: retryReason(error) });
        const waitMs = fullJitterDelay(attempt, this.backoff, this.random);
        this.logger.debug(
          { event: 'upstream_retry', path, attempt: attempt + 1, waitMs },
          'retrying upstream request',
        );
        await this.delay(waitMs);
      }
    }

    throw lastError instanceof DomainError
      ? lastError
      : new TransientUpstreamError(`Request to ${path} failed`, { cause: lastError });
  }

  private async attempt(
    url: string,
    timeoutMs: number,
    externalSignal: AbortSignal | undefined,
    endpoint: string,
  ): Promise<string> {
    const stopTimer = this.metrics.upstreamDuration.startTimer({ endpoint });
    this.metrics.upstreamInFlight.inc();
    try {
      return await this.execute(url, timeoutMs, externalSignal, endpoint);
    } finally {
      stopTimer();
      this.metrics.upstreamInFlight.dec();
    }
  }

  private async execute(
    url: string,
    timeoutMs: number,
    externalSignal: AbortSignal | undefined,
    endpoint: string,
  ): Promise<string> {
    const timeout = AbortSignal.timeout(timeoutMs);
    const signal =
      externalSignal === undefined ? timeout : AbortSignal.any([timeout, externalSignal]);

    let response;
    try {
      response = await request(url, {
        method: 'GET',
        dispatcher: this.agent,
        signal,
        headers: { accept: 'application/xml', 'accept-encoding': 'gzip, deflate' },
      });
    } catch (cause) {
      this.metrics.upstreamRequests.inc({ endpoint, outcome: 'timeout' });
      throw new TransientUpstreamError(`Network failure calling ${url}`, { cause });
    }

    const body = decodeBody(
      Buffer.from(await response.body.arrayBuffer()),
      response.headers['content-encoding'],
    );

    if (response.statusCode >= 400) {
      this.metrics.upstreamRequests.inc({
        endpoint,
        outcome: response.statusCode >= 500 ? 'server_error' : 'client_error',
      });
      throw upstreamErrorFor(
        response.statusCode,
        `Upstream responded ${response.statusCode} for ${url}: ${body.slice(0, 200)}`,
      );
    }

    this.metrics.upstreamRequests.inc({ endpoint, outcome: 'success' });
    return body;
  }
}

function retryReason(error: unknown): string {
  return error instanceof DomainError ? error.code : 'unknown';
}

function decodeBody(raw: Buffer, contentEncoding: string | string[] | undefined): string {
  const encoding = (Array.isArray(contentEncoding) ? contentEncoding[0] : contentEncoding)
    ?.trim()
    .toLowerCase();

  switch (encoding) {
    case 'gzip':
      return gunzipSync(raw).toString('utf8');
    case 'deflate':
      return inflateSync(raw).toString('utf8');
    case 'br':
      return brotliDecompressSync(raw).toString('utf8');
    default:
      return raw.toString('utf8');
  }
}
