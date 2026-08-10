import { z } from 'zod';

const bool = (def: boolean) =>
  z
    .enum(['true', 'false'])
    .default(def ? 'true' : 'false')
    .transform((v) => v === 'true');

const int = (def: number, min: number, max: number) =>
  z.coerce.number().int().min(min).max(max).default(def);

export const envSchema = z
  .object({
    NODE_ENV: z.enum(['development', 'test', 'production']).default('development'),
    PORT: int(3000, 1, 65535),
    LOG_LEVEL: z.enum(['fatal', 'error', 'warn', 'info', 'debug', 'trace', 'silent']).optional(),

    DATABASE_URL: z.string().url(),

    VPIC_BASE_URL: z.string().url().default('https://vpic.nhtsa.dot.gov/api/vehicles'),
    VPIC_TIMEOUT_MS: int(15_000, 1_000, 120_000),
    VPIC_MAX_RETRIES: int(3, 0, 10),

    SYNC_CONCURRENCY: int(16, 1, 64),
    TYPES_TTL_HOURS: int(24, 1, 24 * 30),
    SYNC_LAZY_TYPES: bool(true),
    SYNC_ONDEMAND_MAX_PER_REQUEST: int(25, 0, 200),
    SYNC_ONDEMAND_TIMEOUT_MS: int(5_000, 100, 60_000),

    SYNC_ON_STARTUP: bool(true),
    SYNC_SWEEP_ON_STARTUP: bool(false),
    SYNC_SWEEP_CRON: z.string().default('0 3 * * *'),
    SYNC_MAKE_LIMIT: z.coerce.number().int().positive().optional(),
    SYNC_FAILURE_THRESHOLD: z.coerce.number().min(0).max(1).default(0.05),

    ADMIN_API_KEY: z.string().min(16).optional(),

    GRAPHQL_PLAYGROUND: bool(false).optional(),
    GRAPHQL_MAX_COMPLEXITY: int(1000, 1, 1_000_000),
    GRAPHQL_MAX_DEPTH: int(10, 1, 50),
    GRAPHQL_MAX_PAGE_SIZE: int(100, 1, 1000),

    METRICS_ENABLED: bool(true),

    METRICS_PORT: int(9464, 0, 65535),
    METRICS_PREFIX: z.string().default('vehicle_svc_'),
  })

  .transform((env) => ({
    ...env,
    LOG_LEVEL: env.LOG_LEVEL ?? (env.NODE_ENV === 'test' ? 'silent' : 'info'),
    GRAPHQL_PLAYGROUND: env.GRAPHQL_PLAYGROUND ?? env.NODE_ENV !== 'production',
  }))
  .superRefine((env, ctx) => {
    if (env.NODE_ENV === 'production' && env.GRAPHQL_PLAYGROUND) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ['GRAPHQL_PLAYGROUND'],
        message: 'Refusing to expose the GraphQL playground in production.',
      });
    }
    if (env.METRICS_ENABLED && env.METRICS_PORT === env.PORT) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ['METRICS_PORT'],
        message: 'METRICS_PORT must differ from PORT — metrics must not bind the public listener.',
      });
    }
  });

export type Env = z.infer<typeof envSchema>;

export function validateEnv(raw: Record<string, unknown>): Env {
  const result = envSchema.safeParse(raw);

  if (!result.success) {
    const details = result.error.issues
      .map((issue) => `  - ${issue.path.join('.') || '(root)'}: ${issue.message}`)
      .join('\n');
    throw new Error(`Invalid environment configuration:\n${details}`);
  }

  return result.data;
}
