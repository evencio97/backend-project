import type { ApolloServerPlugin, GraphQLRequestListener } from '@apollo/server';
import { Plugin } from '@nestjs/apollo';
import { Injectable } from '@nestjs/common';
import { Kind, type OperationDefinitionNode } from 'graphql';
import { MetricsService } from '../../../infrastructure/observability/metrics.service';
import { normaliseOperationName } from '../../../infrastructure/observability/operation-name';

@Plugin()
@Injectable()
export class GraphqlMetricsPlugin implements ApolloServerPlugin {
  constructor(private readonly metrics: MetricsService) {}

  requestDidStart(): Promise<GraphQLRequestListener<Record<string, unknown>>> {
    const started = process.hrtime.bigint();
    let operationName = 'other';

    return Promise.resolve({
      didResolveOperation: ({ request, operation }) => {
        const parsedName =
          operation === undefined
            ? undefined
            : (operation.name?.value ?? firstFieldName(operation));

        operationName = normaliseOperationName(parsedName ?? request.operationName);
        return Promise.resolve();
      },

      willSendResponse: ({ response }) => {
        const seconds = Number(process.hrtime.bigint() - started) / 1e9;
        const errors = response.body.kind === 'single' ? response.body.singleResult.errors : [];
        const failed = errors !== undefined && errors.length > 0;

        this.metrics.graphqlDuration.observe(
          { operation_name: operationName, outcome: failed ? 'error' : 'success' },
          seconds,
        );

        for (const error of errors ?? []) {
          const code = error.extensions?.['code'];
          this.metrics.graphqlErrors.inc({
            code: typeof code === 'string' ? code : 'UNKNOWN',
          });
        }

        return Promise.resolve();
      },
    });
  }
}

function firstFieldName(operation: OperationDefinitionNode): string | undefined {
  for (const selection of operation.selectionSet.selections) {
    if (selection.kind === Kind.FIELD) {
      return selection.name.value;
    }
  }
  return undefined;
}
