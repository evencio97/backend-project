import {
  isRetryable,
  PermanentUpstreamError,
  PersistenceError,
  SchemaValidationError,
  TransientUpstreamError,
  upstreamErrorFor,
  XmlParseError,
} from '../domain-error';

describe('domain errors', () => {
  it('classifies 5xx as transient', () => {
    const error = upstreamErrorFor(503, 'service unavailable');

    expect(error).toBeInstanceOf(TransientUpstreamError);
    expect(error.retryable).toBe(true);
  });

  it.each([408, 429])('treats %i as transient despite being 4xx', (status) => {
    expect(upstreamErrorFor(status, 'slow down')).toBeInstanceOf(TransientUpstreamError);
  });

  it.each([400, 401, 403, 404, 422])('treats %i as permanent', (status) => {
    const error = upstreamErrorFor(status, 'bad request');

    expect(error).toBeInstanceOf(PermanentUpstreamError);
    expect(error.retryable).toBe(false);
  });

  it('does not retry parse or validation failures — the payload will not change', () => {
    expect(isRetryable(new XmlParseError('malformed'))).toBe(false);
    expect(isRetryable(new SchemaValidationError('unexpected shape'))).toBe(false);
  });

  it('retries persistence failures', () => {
    expect(isRetryable(new PersistenceError('connection lost'))).toBe(true);
  });

  it('treats unknown throwables as non-retryable', () => {
    expect(isRetryable(new Error('boom'))).toBe(false);
    expect(isRetryable('boom')).toBe(false);
    expect(isRetryable(undefined)).toBe(false);
  });

  it('preserves the underlying cause for diagnosis', () => {
    const cause = new Error('ECONNRESET');
    const error = new TransientUpstreamError('fetch failed', { cause });

    expect(error.cause).toBe(cause);
    expect(error.name).toBe('TransientUpstreamError');
  });
});
