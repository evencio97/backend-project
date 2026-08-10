import { GraphQLError, type GraphQLFormattedError } from 'graphql';

const CLIENT_ERROR_CODES = new Set([
  'BAD_USER_INPUT',
  'GRAPHQL_VALIDATION_FAILED',
  'GRAPHQL_PARSE_FAILED',
  'PERSISTED_QUERY_NOT_FOUND',
  'QUERY_TOO_DEEP',
  'QUERY_TOO_COMPLEX',
]);

export type ErrorLogger = (payload: Record<string, unknown>, message: string) => void;

export function isClientError(formatted: GraphQLFormattedError, original: unknown): boolean {
  const code = formatted.extensions?.['code'];
  if (typeof code === 'string' && CLIENT_ERROR_CODES.has(code)) {
    return true;
  }

  return original instanceof GraphQLError && original.originalError === undefined;
}

export function createErrorFormatter(isProduction: boolean, logError: ErrorLogger) {
  return (formatted: GraphQLFormattedError, original: unknown): GraphQLFormattedError => {
    const code = formatted.extensions?.['code'];

    if (isClientError(formatted, original)) {
      return { ...formatted, extensions: { ...formatted.extensions, stacktrace: undefined } };
    }

    logError(
      {
        event: 'graphql_internal_error',
        code: typeof code === 'string' ? code : 'UNKNOWN',
        path: formatted.path,
        err: original instanceof GraphQLError ? (original.originalError ?? original) : original,
      },
      formatted.message,
    );

    if (!isProduction) {
      return { ...formatted, extensions: { ...formatted.extensions, stacktrace: undefined } };
    }

    return {
      message: 'Internal server error',
      ...(formatted.path === undefined ? {} : { path: formatted.path }),
      extensions: { code: 'INTERNAL_SERVER_ERROR' },
    };
  };
}
