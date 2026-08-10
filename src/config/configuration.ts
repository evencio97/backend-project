import type { Env } from './env.schema';

export const buildConfig = (env: Env) =>
  ({
    env: env.NODE_ENV,
    isProduction: env.NODE_ENV === 'production',
    isTest: env.NODE_ENV === 'test',
    port: env.PORT,
    logLevel: env.LOG_LEVEL,

    database: {
      url: env.DATABASE_URL,
    },

    vpic: {
      baseUrl: env.VPIC_BASE_URL,
      timeoutMs: env.VPIC_TIMEOUT_MS,
      maxRetries: env.VPIC_MAX_RETRIES,
    },

    sync: {
      concurrency: env.SYNC_CONCURRENCY,
      typesTtlMs: env.TYPES_TTL_HOURS * 60 * 60 * 1000,
      lazyTypes: env.SYNC_LAZY_TYPES,
      onDemandMaxPerRequest: env.SYNC_ONDEMAND_MAX_PER_REQUEST,
      onDemandTimeoutMs: env.SYNC_ONDEMAND_TIMEOUT_MS,
      onStartup: env.SYNC_ON_STARTUP,
      sweepOnStartup: env.SYNC_SWEEP_ON_STARTUP,
      sweepCron: env.SYNC_SWEEP_CRON,
      makeLimit: env.SYNC_MAKE_LIMIT,
      failureThreshold: env.SYNC_FAILURE_THRESHOLD,
    },

    admin: {
      apiKey: env.ADMIN_API_KEY,

      enabled: env.ADMIN_API_KEY !== undefined,
    },

    graphql: {
      playground: env.GRAPHQL_PLAYGROUND,
      maxComplexity: env.GRAPHQL_MAX_COMPLEXITY,
      maxDepth: env.GRAPHQL_MAX_DEPTH,
      maxPageSize: env.GRAPHQL_MAX_PAGE_SIZE,
    },

    metrics: {
      enabled: env.METRICS_ENABLED,
      port: env.METRICS_PORT,
      prefix: env.METRICS_PREFIX,
    },
  }) as const;

export type AppConfig = ReturnType<typeof buildConfig>;

export const CONFIG = Symbol('APP_CONFIG');
