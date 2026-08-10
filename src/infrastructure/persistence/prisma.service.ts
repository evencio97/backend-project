import { Inject, Injectable, type OnModuleDestroy, type OnModuleInit } from '@nestjs/common';
import { PrismaPg } from '@prisma/adapter-pg';
import { PrismaClient } from '@prisma/client';
import { CONFIG, type AppConfig } from '../../config/configuration';

function withSoftDeleteFilter(client: PrismaClient) {
  return client.$extends({
    name: 'soft-delete-make',
    query: {
      make: {
        async $allOperations({ operation, args, query }) {
          const filtered = new Set([
            'findFirst',
            'findFirstOrThrow',
            'findMany',
            'count',
            'aggregate',
          ]);

          if (filtered.has(operation)) {
            const typed = args as { where?: Record<string, unknown> };
            typed.where = { deletedAt: null, ...typed.where };
          }

          return query(args);
        },
      },
    },
  });
}

export type ExtendedPrismaClient = ReturnType<typeof withSoftDeleteFilter>;

@Injectable()
export class PrismaService implements OnModuleInit, OnModuleDestroy {
  private readonly base: PrismaClient;
  readonly client: ExtendedPrismaClient;

  constructor(@Inject(CONFIG) config: AppConfig) {
    this.base = new PrismaClient({
      adapter: new PrismaPg({ connectionString: config.database.url }),
    });
    this.client = withSoftDeleteFilter(this.base);
  }

  async onModuleInit(): Promise<void> {
    await this.base.$connect();
  }

  async onModuleDestroy(): Promise<void> {
    await this.base.$disconnect();
  }

  get raw(): PrismaClient {
    return this.base;
  }

  async healthCheck(): Promise<void> {
    await this.base.$queryRaw`SELECT 1`;
  }
}
