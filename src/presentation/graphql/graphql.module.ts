import { Module } from '@nestjs/common';
import { ApolloDriver, type ApolloDriverConfig } from '@nestjs/apollo';
import { GraphQLModule as NestGraphQLModule } from '@nestjs/graphql';
import { Logger } from 'nestjs-pino';
import { join } from 'node:path';
import { TypesFreshnessService } from '../../application/sync/types-freshness.service';
import { SyncModule } from '../../application/sync/sync.module';
import { CONFIG, type AppConfig } from '../../config/configuration';
import { MAKE_REPOSITORY, type MakeRepositoryPort } from '../../domain/ports/make-repository.port';
import { createErrorFormatter } from './error-formatter';
import { ComplexityPlugin } from './guards/complexity.plugin';
import { GraphqlMetricsPlugin } from './guards/metrics.plugin';
import { depthLimit } from './guards/depth-limit.rule';
import { createLoaders } from './loaders/make.loaders';
import { MakeResolver } from './make.resolver';

@Module({
  imports: [
    SyncModule,
    NestGraphQLModule.forRootAsync<ApolloDriverConfig>({
      driver: ApolloDriver,

      imports: [SyncModule],

      inject: [CONFIG, MAKE_REPOSITORY, TypesFreshnessService, Logger],
      useFactory: (
        config: AppConfig,
        repository: MakeRepositoryPort,
        freshness: TypesFreshnessService,
        logger: Logger,
      ) => ({
        autoSchemaFile: config.isProduction ? true : join(process.cwd(), 'schema.graphql'),
        sortSchema: true,
        path: '/graphql',
        playground: false,
        introspection: !config.isProduction,
        ...(config.graphql.playground ? { graphiql: true } : {}),

        validationRules: [depthLimit(config.graphql.maxDepth)],

        context: () => ({ loaders: createLoaders({ config, repository, freshness }) }),

        formatError: createErrorFormatter(config.isProduction, (payload, message) => {
          logger.error({ ...payload, msg: message });
        }),
      }),
    }),
  ],
  providers: [MakeResolver, ComplexityPlugin, GraphqlMetricsPlugin],
})
export class GraphqlModule {}
