import { Inject, Injectable } from '@nestjs/common';
import { GraphQLSchemaHost } from '@nestjs/graphql';
import type { ApolloServerPlugin, GraphQLRequestListener } from '@apollo/server';
import { Plugin } from '@nestjs/apollo';
import { GraphQLError } from 'graphql';
import { fieldExtensionsEstimator, getComplexity, simpleEstimator } from 'graphql-query-complexity';
import { CONFIG, type AppConfig } from '../../../config/configuration';
import { MetricsService } from '../../../infrastructure/observability/metrics.service';

@Plugin()
@Injectable()
export class ComplexityPlugin implements ApolloServerPlugin {
  constructor(
    @Inject(CONFIG) private readonly config: AppConfig,
    private readonly schemaHost: GraphQLSchemaHost,
    private readonly metrics: MetricsService,
  ) {}

  requestDidStart(): Promise<GraphQLRequestListener<Record<string, unknown>>> {
    const maxComplexity = this.config.graphql.maxComplexity;
    const { schema } = this.schemaHost;
    const metrics = this.metrics;

    return Promise.resolve({
      didResolveOperation: ({ request, document }) => {
        const complexity = getComplexity({
          schema,
          query: document,
          ...(request.operationName === undefined ? {} : { operationName: request.operationName }),
          ...(request.variables === undefined ? {} : { variables: request.variables }),
          estimators: [fieldExtensionsEstimator(), simpleEstimator({ defaultComplexity: 1 })],
        });

        metrics.graphqlComplexity.observe(complexity);

        if (complexity > maxComplexity) {
          throw new GraphQLError(
            `Query complexity ${complexity} exceeds the maximum of ${maxComplexity}.`,
            { extensions: { code: 'QUERY_TOO_COMPLEX', complexity, maxComplexity } },
          );
        }

        return Promise.resolve();
      },
    });
  }
}
