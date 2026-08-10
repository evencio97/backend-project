import 'dotenv/config';

process.env['NODE_ENV'] ??= 'test';
process.env['LOG_LEVEL'] ??= 'silent';
process.env['SYNC_ON_STARTUP'] = 'false';
process.env['SYNC_SWEEP_ON_STARTUP'] = 'false';
process.env['SYNC_SWEEP_CRON'] = '';
process.env['SYNC_LAZY_TYPES'] = 'true';
process.env['VPIC_BASE_URL'] ??= 'http://127.0.0.1:9';
process.env['METRICS_PORT'] = '0';
process.env['ADMIN_API_KEY'] ??= 'integration-test-admin-key';

if (process.env['DATABASE_URL'] === undefined) {
  throw new Error(
    'DATABASE_URL is required for integration tests. Run `docker compose up -d postgres` first.',
  );
}
