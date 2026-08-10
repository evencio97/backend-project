import { GraphQLError, type GraphQLFormattedError } from 'graphql';
import { createErrorFormatter } from '../error-formatter';

const formattedWith = (
  code: string | undefined,
  extras: Partial<GraphQLFormattedError> = {},
): GraphQLFormattedError => ({
  message: 'something happened',
  path: ['makes'],
  ...(code === undefined ? {} : { extensions: { code } }),
  ...extras,
});

function build(isProduction: boolean) {
  const logged: { payload: Record<string, unknown>; message: string }[] = [];
  const format = createErrorFormatter(isProduction, (payload, message) =>
    logged.push({ payload, message }),
  );
  return { format, logged };
}

describe('createErrorFormatter', () => {
  it.each([
    'BAD_USER_INPUT',
    'GRAPHQL_VALIDATION_FAILED',
    'GRAPHQL_PARSE_FAILED',
    'QUERY_TOO_DEEP',
    'QUERY_TOO_COMPLEX',
  ])('keeps %s actionable in production', (code) => {
    const { format, logged } = build(true);

    const result = format(formattedWith(code), new GraphQLError('bad input'));

    expect(result.message).toBe('something happened');
    expect(result.extensions?.['code']).toBe(code);
    expect(logged).toEqual([]);
  });

  it('masks an internal error in production', () => {
    const { format } = build(true);

    const result = format(
      formattedWith('INTERNAL_SERVER_ERROR'),
      new GraphQLError('boom', { originalError: new Error('connection refused') }),
    );

    expect(result.message).toBe('Internal server error');
    expect(result.extensions).toEqual({ code: 'INTERNAL_SERVER_ERROR' });
  });

  it('logs the internal error before masking it', () => {
    const { format, logged } = build(true);
    const cause = new Error('connection refused');

    format(
      formattedWith('INTERNAL_SERVER_ERROR'),
      new GraphQLError('boom', { originalError: cause }),
    );

    expect(logged).toHaveLength(1);
    expect(logged[0]?.payload).toMatchObject({
      event: 'graphql_internal_error',
      code: 'INTERNAL_SERVER_ERROR',
      path: ['makes'],
      err: cause,
    });
  });

  it('logs the underlying cause, unwrapping the GraphQL wrapper when there is one', () => {
    const { format, logged } = build(true);
    const cause = new TypeError('cannot read property of undefined');
    const raw = new Error('raw failure');

    format(formattedWith(undefined), new GraphQLError('wrapped', { originalError: cause }));
    format(formattedWith(undefined), raw);

    expect(logged[0]?.payload['err']).toBe(cause);
    expect(logged[1]?.payload['err']).toBe(raw);
  });

  it('keeps the real message outside production but still logs it', () => {
    const { format, logged } = build(false);

    const result = format(formattedWith('INTERNAL_SERVER_ERROR'), new Error('detail'));

    expect(result.message).toBe('something happened');
    expect(logged).toHaveLength(1);
  });

  it('never leaks a stack trace to the caller', () => {
    const { format } = build(false);

    const result = format(
      formattedWith('BAD_USER_INPUT', {
        extensions: { code: 'BAD_USER_INPUT', stacktrace: ['a'] },
      }),
      new GraphQLError('bad'),
    );

    expect(result.extensions?.['stacktrace']).toBeUndefined();
  });

  it('treats a wrapped resolver failure as internal, and a bare schema error as a client error', () => {
    const { format, logged } = build(true);

    format({ message: 'boom' }, new GraphQLError('boom', { originalError: new Error('db down') }));
    expect(logged).toHaveLength(1);

    format({ message: 'unknown field' }, new GraphQLError('unknown field'));
    expect(logged).toHaveLength(1);
  });
});
