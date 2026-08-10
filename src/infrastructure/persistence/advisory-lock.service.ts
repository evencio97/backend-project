import { Inject, Injectable } from '@nestjs/common';
import { PinoLogger } from 'nestjs-pino';
import { Client } from 'pg';
import { CONFIG, type AppConfig } from '../../config/configuration';

export const SYNC_LOCK_KEY = 8_274_401_155_003_921n % 2_147_483_647n;

@Injectable()
export class AdvisoryLockService {
  constructor(
    @Inject(CONFIG) private readonly config: AppConfig,
    private readonly logger: PinoLogger,
  ) {
    this.logger.setContext(AdvisoryLockService.name);
  }

  async withLock<T>(fn: () => Promise<T>): Promise<T | null> {
    const client = new Client({ connectionString: this.config.database.url });
    await client.connect();

    try {
      const result = await client.query<{ locked: boolean }>(
        'SELECT pg_try_advisory_lock($1) AS locked',
        [SYNC_LOCK_KEY.toString()],
      );

      if (result.rows[0]?.locked !== true) {
        this.logger.info(
          { event: 'sync_lock_declined' },
          'another instance holds the sync lock; skipping',
        );
        return null;
      }

      try {
        return await fn();
      } finally {
        await client.query('SELECT pg_advisory_unlock($1)', [SYNC_LOCK_KEY.toString()]);
      }
    } finally {
      await client.end();
    }
  }
}
